// ログイン (design-spec 6.7). Coming from a page (`return`), the sign-in ends with a login code handed back to that
// page; a page that matched a site URL only through "*" is shown first and needs 戻る when already signed in (ADR-020).

import { extensionOfReturnHost } from "@wild-thread/contract/extension-id";
import { emailMax, passwordMax } from "@wild-thread/contract/limits";
import { matchSiteUrl } from "@wild-thread/contract/site-url";
import { AuthHeading, AuthLayout, Button, FormError, TextField, useWords } from "@wild-thread/ui";
import { createSignal, createUniqueId, Match, onSettled, Show, Switch } from "solid-js";
import { type Api, logError, reasonOf } from "./api";
import { safeNext } from "./routes";
import { type SignInResult, signIn } from "./sign-in";

export type LoginProps = {
  api: Api;
  projectName: string | null;
  siteUrls: readonly string[];
  signedIn: boolean;
  /** `return`: the page to go back to. Only an http(s) URL counts. */
  returnTo: string | null;
  next: string | null;
  onSignedIn: () => Promise<void>;
  go: (to: string) => void;
  /** Leaves the admin for the page; tests replace it. */
  leave?: (url: string) => void;
};

/** The page's URL and origin when `value` is an http(s) URL; null otherwise. */
export function returnTarget(value: string | null): { url: string; origin: string } | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return { url: url.href, origin: url.origin };
}

/** The extension's sign-in window comes back to `https://<its ID>.chromiumapp.org/` (ADR-007). */
const isExtensionReturn = (origin: string) => extensionOfReturnHost(new URL(origin).hostname) !== null;

export function Login(props: LoginProps) {
  const words = useWords();
  const t = () => words.t.auth.login;
  const target = () => returnTarget(props.returnTo);
  // Where the sign-in goes back to is read with the button, before signing in (design-spec 6.7).
  const noteId = createUniqueId();
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal<Exclude<SignInResult, "ok"> | null>(null);
  const [sending, setSending] = createSignal(false);
  // The code to go back with could not be made (the server stopped answering): shown above 戻る (design-spec 6.7).
  const [codeFailed, setCodeFailed] = createSignal(false);
  // `form`, `confirm` (元のページに戻りますか), or `leaving` while the code is made and the page opens. Signed in
  // already, the page comes back at once when it matches without "*", and is shown first with "*" (design-spec 6.7).
  const [view, setView] = createSignal<"form" | "confirm" | "leaving">(() => {
    const page = target();
    if (!props.signedIn || !page) return "form";
    return matchSiteUrl(page.origin, props.siteUrls) === "wildcard" ? "confirm" : "leaving";
  });
  // replace: the sign-in screen leaves the history, so the page's back button does not land on it and send back again.
  const leave = (url: string) => (props.leave ?? ((to: string) => location.replace(to)))(url);

  // The server decides which extensions may have a code (EXTENSION_IDS); one it refuses ends in the admin instead.
  const returnsToPage = () => {
    const page = target();
    return page && (isExtensionReturn(page.origin) || matchSiteUrl(page.origin, props.siteUrls)) ? page : null;
  };
  const afterSignIn = () => props.go(safeNext(props.next) ?? "/comments");

  /** `confirmed`: the person saw where it goes (ADR-020; the server needs it for a page matched through "*"). */
  async function goBack(page: { url: string }, confirmed: boolean) {
    setView("leaving");
    setCodeFailed(false);
    try {
      const { redirectTo } = await props.api.auth.createLoginCode({ returnTo: page.url, confirmed });
      leave(redirectTo);
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === "NOT_SIGNED_IN" || reason === "ACCOUNT_REMOVED") return setView("form");
      // Not a site URL (any more): the sign-in still worked, so the admin opens instead.
      if (reason === "ORIGIN_NOT_ALLOWED") return afterSignIn();
      logError("could not make a login code", error);
      setCodeFailed(true);
      setView("confirm");
    }
  }

  onSettled(() => {
    const page = target();
    if (page && view() === "leaving") void goBack(page, false);
  });

  async function submit() {
    if (sending()) return;
    setSending(true);
    setError(null);
    try {
      const result = await signIn(email(), password());
      if (result !== "ok") return setError(result);
      await props.onSignedIn();
      const page = target();
      // The note under the button already showed where it goes back to, so there is nothing more to confirm.
      if (page) await goBack(page, returnsToPage() !== null);
      else afterSignIn();
    } catch (error) {
      // Signed in, but who it is could not be asked: the server stopped answering.
      logError("could not finish the sign-in", error);
      setError("unreachable");
    } finally {
      setSending(false);
    }
  }

  const message = () => {
    switch (error()) {
      case "invalid":
        return t().invalid;
      case "removed":
        return t().accountRemoved;
      case "limited":
        return t().rateLimited;
      case "unreachable":
        return t().unreachable;
      default:
        return null;
    }
  };

  return (
    <Show when={view() !== "leaving"}>
      <AuthLayout>
        <Switch>
          <Match when={view() === "confirm" && target()}>
            {(page) => (
              <form
                class="wt-auth__form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void goBack(page(), true);
                }}
              >
                <AuthHeading project={props.projectName ?? undefined} title={t().returnTitle} />
                {/* The extension's return address means nothing to a reader (design-spec 6.7). */}
                <Show when={!isExtensionReturn(page().origin)}>
                  <p class="wt-auth__origin" translate="no">
                    {page().origin}
                  </p>
                </Show>
                <Show when={codeFailed()}>
                  <FormError>{t().unreachable}</FormError>
                </Show>
                <Button variant="primary" size="auth" full type="submit">
                  {t().back}
                </Button>
              </form>
            )}
          </Match>
          <Match when={view() === "form"}>
            {/* novalidate: the screens show their own words (design-spec 6.11), not the browser's. */}
            <form
              class="wt-auth__form"
              novalidate
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <AuthHeading project={props.projectName ?? undefined} title={t().title} />
              <TextField
                size="auth"
                name="email"
                type="email"
                autocomplete="email"
                label={t().email}
                maxLength={emailMax}
                value={email()}
                onChange={setEmail}
              />
              <TextField
                size="auth"
                name="password"
                type="password"
                autocomplete="current-password"
                label={t().password}
                maxLength={passwordMax}
                value={password()}
                onChange={setPassword}
              />
              <Show when={message()}>{(text) => <FormError>{text()}</FormError>}</Show>
              <Button
                variant="primary"
                size="auth"
                full
                type="submit"
                aria-disabled={sending()}
                aria-describedby={returnsToPage() ? noteId : undefined}
              >
                {t().submit}
              </Button>
              {/* Only where the sign-in will really go back: a page under the site URLs, or the extension, whose
                  address means nothing to a reader (design-spec 6.7). */}
              <Show when={returnsToPage()}>
                {(page) => (
                  <p class="wt-auth__note" id={noteId}>
                    <Show when={!isExtensionReturn(page().origin)} fallback={t().returnToExtension}>
                      {t().returnNote[0]}
                      <span translate="no">{page().origin}</span>
                      {t().returnNote[1]}
                    </Show>
                  </p>
                )}
              </Show>
            </form>
          </Match>
        </Switch>
      </AuthLayout>
    </Show>
  );
}
