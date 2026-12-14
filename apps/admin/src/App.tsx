// The admin's screens (02-01, section 4). site.check and auth.me decide where a path goes (routes.ts). The sign-in is
// its own screen; the comment list and the settings share the header with ログアウト, and their content renders in it.
import type { User } from "@wild-thread/contract";
import { AdminLayout, AuthLayout, Button, FormError, useWords } from "@wild-thread/ui";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { type Api, isSignedOutError, logError } from "./api";
import { Login } from "./Login";
import { currentLocation, navigate } from "./router";
import { route, type Screen } from "./routes";
import { signOut } from "./sign-in";

type Site = {
  mode: "shared" | "local";
  projectName: string | null;
  needsSetup: boolean;
  siteUrls: string[];
};

export function App(props: { api: Api }) {
  const words = useWords();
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

  async function load() {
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
    } catch (error) {
      logError("could not load the admin", error);
      setUnreachable(true);
    }
  }

  async function retry() {
    if (retrying()) return;
    setRetrying(true);
    try {
      await load();
    } finally {
      setRetrying(false);
    }
  }

  const go = (to: string) => {
    navigate(to);
    const known = site();
    if (known) settle(known, user());
  };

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
    go("/login");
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
          </AuthLayout>
        </Show>
      }
    >
      {(known) => (
        <Switch>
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
                hrefs={{ comments: "/comments", settings: "/settings" }}
                user={me()}
                onLogout={known().mode === "shared" ? () => void logout() : undefined}
                logoutFailed={logoutFailed()}
                width={screen() === "settings" ? "narrow" : "wide"}
              />
            )}
          </Match>
        </Switch>
      )}
    </Show>
  );
}
