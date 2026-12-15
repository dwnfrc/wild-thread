// The admin's screens (02-01, section 4). site.check and auth.me decide where a path goes (routes.ts). The sign-in is
// its own screen; the comment list and the settings share the header with ログアウト, and their content renders in it.
import type { User } from "@wild-thread/contract";
import { AdminLayout, AuthLayout, Button, createAnnouncer, FormError, useWords } from "@wild-thread/ui";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { type Api, isSignedOutError, logError } from "./api";
import { Comments } from "./Comments";
import { focusHeading } from "./focus";
import { Login } from "./Login";
import { currentLocation, navigate } from "./router";
import { route, type Screen } from "./routes";
import { Settings } from "./Settings";
import { Join, Setup } from "./SignUp";
import { signOut } from "./sign-in";

type Site = {
  mode: "shared" | "local";
  projectName: string | null;
  needsSetup: boolean;
  siteUrls: string[];
};

const hrefsFor = (role: User["role"]) =>
  role === "owner" ? { comments: "/comments", settings: "/settings" } : { comments: "/comments" };

/** The token of an invite link's path; empty when the path cannot be read (a stray "%"). */
function inviteToken(path: string): string {
  try {
    return decodeURIComponent(path.slice("/invite/".length));
  } catch {
    return "";
  }
}

export function App(props: { api: Api }) {
  const words = useWords();
  const { announce, Region } = createAnnouncer();
  const [site, setSite] = createSignal<Site | null>(null);
  const [user, setUser] = createSignal<User | null>(null);
  const [screen, setScreen] = createSignal<Screen | null>(null);
  // Who is signed in could not be asked (design-spec 6.7): the sign-in layout with サーバーに接続できません and 再試行.
  const [unreachable, setUnreachable] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);
  const [logoutFailed, setLogoutFailed] = createSignal(false);

  /** Follows redirects until a path opens a screen. Reads window.location: signals show new values only after a flush. */
  function settle(known: Site, me: User | null) {
    for (let hops = 0; hops < 5; hops++) {
      const next = route(window.location.pathname, new URLSearchParams(window.location.search), {
        mode: known.mode,
        needsSetup: known.needsSetup,
        user: me,
      });
      if ("screen" in next) return setScreen(next.screen);
      navigate(next.redirect, { replace: true });
    }
  }

  async function whoAmI(): Promise<User | null> {
    try {
      return (await props.api.auth.me()).user;
    } catch (error) {
      if (isSignedOutError(error)) return null;
      throw error;
    }
  }

  /** False when the server could not be asked: the screen then says so, whatever it showed before. */
  async function load(): Promise<boolean> {
    try {
      const answer = await props.api.site.check();
      const known: Site = {
        mode: answer.mode,
        projectName: answer.projectName,
        needsSetup: answer.needsSetup,
        siteUrls: answer.siteUrls,
      };
      const me = answer.needsSetup ? null : await whoAmI();
      setUnreachable(false);
      setSite(known);
      setUser(me);
      settle(known, me);
      return true;
    } catch (error) {
      logError("could not load the admin", error);
      setSite(null);
      setUnreachable(true);
      return false;
    }
  }

  async function retry() {
    if (retrying()) return;
    setRetrying(true);
    let loaded = false;
    try {
      loaded = await load();
    } finally {
      setRetrying(false);
    }
    // Failing again leaves the same words on the screen, which are not read out again by themselves.
    if (loaded) focusHeading();
    else announce(words.t.auth.login.unreachable);
  }

  /**
   * `me` is who is signed in from now on: a setter's value is read only after the next flush. `replace` keeps a
   * screen that made an account out of the history, so 戻る does not show its form again.
   */
  const go = (to: string, me: User | null = user(), options: { replace?: boolean } = {}) => {
    navigate(to, options);
    const known = site();
    if (known) settle(known, me);
  };

  // A call came back signed out: to the sign-in, and back here afterwards (02-01, section 8).
  function signedOut() {
    setUser(null);
    go(`/login?${new URLSearchParams({ next: `${window.location.pathname}${window.location.search}` })}`, null);
  }

  onSettled(() => {
    void load();
    const onPop = () => {
      const known = site();
      if (known) settle(known, user());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  });

  // A failed sign-out keeps the screen: going to the sign-in would look signed out with the session still alive.
  async function logout() {
    setLogoutFailed(false);
    if (!(await signOut())) return setLogoutFailed(true);
    setUser(null);
    go("/login", null);
  }

  return (
    <Show
      when={site()}
      fallback={
        <Show when={unreachable()}>
          <AuthLayout>
            <div class="wt-auth__form">
              <FormError>{words.t.auth.login.unreachable}</FormError>
              <Button
                variant="primary"
                size="auth"
                full
                aria-disabled={retrying()}
                aria-busy={retrying()}
                onClick={() => void retry()}
              >
                {words.t.admin.empty.retry}
              </Button>
            </div>
            <Region />
          </AuthLayout>
        </Show>
      }
    >
      {(known) => (
        <Switch>
          <Match when={screen() === "setup"}>
            <Setup
              api={props.api}
              mode={known().mode}
              projectName={known().projectName}
              onDone={() => {
                // The new owner starts on the settings (site URLs, invite links); the local mode has nothing there to
                // do first, so it starts on the comments (design-spec 6.8).
                navigate(known().mode === "local" ? "/comments" : "/settings", { replace: true });
                void load();
              }}
              onRecheck={load}
            />
          </Match>
          <Match when={screen() === "invite"}>
            <Join
              api={props.api}
              token={inviteToken(currentLocation().path)}
              onJoined={(joined) => {
                setUser(joined);
                go("/comments", joined, { replace: true });
              }}
            />
          </Match>
          <Match when={screen() === "login"}>
            <Login
              api={props.api}
              projectName={known().projectName}
              siteUrls={known().siteUrls}
              signedIn={user() !== null}
              returnTo={currentLocation().query.get("return")}
              next={currentLocation().query.get("next")}
              onSignedIn={async () => {
                setUser(await whoAmI());
              }}
              go={go}
            />
          </Match>
          <Match when={(screen() === "comments" || screen() === "settings") && user()}>
            {(me) => (
              <AdminLayout
                projectName={known().projectName ?? ""}
                current={screen() === "settings" ? "settings" : "comments"}
                hrefs={hrefsFor(me().role)}
                user={me()}
                onLogout={known().mode === "shared" ? () => void logout() : undefined}
                logoutFailed={logoutFailed()}
                width={screen() === "settings" ? "narrow" : "wide"}
              >
                <Show when={screen() === "comments"}>
                  <Comments
                    api={props.api}
                    mode={known().mode}
                    siteUrls={known().siteUrls}
                    role={me().role}
                    onSignedOut={signedOut}
                  />
                </Show>
                <Show when={screen() === "settings"}>
                  <Settings
                    api={props.api}
                    mode={known().mode}
                    onSignedOut={signedOut}
                    onProjectChange={(change) =>
                      setSite((s) =>
                        s === null
                          ? s
                          : {
                              ...s,
                              projectName: change.name ?? s.projectName,
                              siteUrls: change.siteUrls ?? s.siteUrls,
                            },
                      )
                    }
                  />
                </Show>
              </AdminLayout>
            )}
          </Match>
        </Switch>
      )}
    </Show>
  );
}
