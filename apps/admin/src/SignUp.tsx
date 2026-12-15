// 参加 and はじめる (design-spec 6.8): the two screens that make an account, in the sign-in's frame (6.7).
import type { JSX } from "@solidjs/web";
import { Email, type User } from "@wild-thread/contract";
import { emailMax, passwordMax, passwordMin, personNameMax, projectNameMax } from "@wild-thread/contract/limits";
import { productName } from "@wild-thread/i18n";
import { AuthHeading, AuthLayout, Button, createAnnouncer, FormError, TextField, useWords } from "@wild-thread/ui";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { type Api, logError, reasonOf } from "./api";
import { focusHeading } from "./focus";

type Field = "projectName" | "name" | "email" | "password";
type Lookup = "loading" | "ready" | "revoked" | "unreachable" | "limited";
type Errors = Partial<Record<Field, string>>;

/**
 * The fields' own errors, checked before sending (design-spec 6.8): the server answers a bad field only as VALIDATION,
 * without saying which. The address is checked with the contract's schema, the one the server uses.
 */
function check(fields: Partial<Record<Field, string>>, words: ReturnType<typeof useWords>["t"]): Errors {
  const errors: Errors = {};
  if (fields.projectName !== undefined && fields.projectName.trim() === "") {
    errors.projectName = words.admin.settings.projectNameRequired;
  }
  if (fields.name !== undefined && fields.name.trim() === "") errors.name = words.auth.join.nameRequired;
  if (fields.email !== undefined && !Email.safeParse(fields.email).success) errors.email = words.auth.join.emailInvalid;
  if (fields.password !== undefined && fields.password.length < passwordMin) {
    errors.password = words.auth.join.passwordShort;
  }
  return errors;
}

/** Focus goes to the first field in error, which says what to fix (its error is tied to it). */
function focusFirstError(form: HTMLFormElement) {
  form.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
}

/** The form's own error for a failed send (design-spec 6.8; the sign-in's words for an unreachable server, 6.7). */
function formError(error: unknown, words: ReturnType<typeof useWords>["t"], what: string): string {
  if (reasonOf(error) === "RATE_LIMITED") return words.auth.join.rateLimited;
  logError(what, error);
  return words.auth.login.unreachable;
}

export type JoinProps = {
  api: Api;
  /** Empty when the link's path could not be read: such a link is not asked about. */
  token: string;
  onJoined: (user: User) => void;
};

/** 参加: an account from an invite link, in the role the link is for. */
export function Join(props: JoinProps) {
  const words = useWords();
  const t = () => words.t.auth.join;
  const { announce, Region } = createAnnouncer();
  const [invite, setInvite] = createSignal<{ projectName: string; role: "member" | "guest" } | null>(null);
  // Before the form can show: the link is looked up (`loading`), turned out stale (`revoked`), or could not be asked.
  const [lookup, setLookup] = createSignal<Lookup>("loading");
  const [retrying, setRetrying] = createSignal(false);
  const [name, setName] = createSignal("");
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [errors, setErrors] = createSignal<Errors>({});
  const [message, setMessage] = createSignal<string | null>(null);
  const [sending, setSending] = createSignal(false);

  /** Returns the new state: the signal shows it only after the next flush. */
  async function look(): Promise<Lookup> {
    const next = await ask();
    setLookup(next);
    return next;
  }
  async function ask(): Promise<Lookup> {
    if (props.token === "") return "revoked";
    try {
      setInvite(await props.api.auth.lookupInvite({ token: props.token }));
      return "ready";
    } catch (error) {
      const reason = reasonOf(error);
      // A link cut short or too long is not a link to anything (the server checks its form first).
      if (reason === "INVITE_REVOKED" || reason === "VALIDATION") return "revoked";
      if (reason === "RATE_LIMITED") return "limited";
      logError("could not look up the invite", error);
      return "unreachable";
    }
  }

  async function retry() {
    if (retrying()) return;
    setRetrying(true);
    let next: Lookup;
    try {
      next = await look();
    } finally {
      setRetrying(false);
    }
    // Failing again leaves the same words on the screen, which are not read out again by themselves.
    if (next === "unreachable") announce(words.t.auth.login.unreachable);
    else if (next === "limited") announce(t().rateLimited);
    else focusHeading();
  }

  async function submit(form: HTMLFormElement) {
    if (sending()) return;
    setMessage(null);
    const found = check({ name: name(), email: email(), password: password() }, words.t);
    setErrors(found);
    if (Object.keys(found).length > 0) return queueMicrotask(() => focusFirstError(form));
    setSending(true);
    try {
      const { user } = await props.api.auth.join({
        token: props.token,
        name: name(),
        email: email(),
        password: password(),
      });
      props.onJoined(user);
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === "EMAIL_TAKEN") {
        setErrors({ email: t().emailTaken });
        queueMicrotask(() => focusFirstError(form));
      } else if (reason === "INVITE_REVOKED") setMessage(t().invalidInvite);
      else setMessage(formError(error, words.t, "could not join"));
    } finally {
      setSending(false);
    }
  }

  // Focus may be on nothing when the link is known (the page just opened, or the admin's 再試行 opened this screen):
  // the heading then says what is here.
  onSettled(() => {
    void look().then(focusHeading);
  });

  return (
    <AuthLayout>
      <Switch>
        <Match when={lookup() === "loading"}>
          <div class="wt-auth__form" aria-busy="true" />
        </Match>
        {/* Stale when opened: nothing to fill in, only a new link from the owner helps (design-spec 6.8). */}
        <Match when={lookup() === "revoked"}>
          <div class="wt-auth__form">
            <AuthHeading title={t().invalidInvite} />
          </div>
        </Match>
        <Match when={lookup() === "unreachable" || lookup() === "limited"}>
          <div class="wt-auth__form">
            <FormError>{lookup() === "limited" ? t().rateLimited : words.t.auth.login.unreachable}</FormError>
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
        </Match>
        <Match when={invite()}>
          {(found) => (
            <form
              class="wt-auth__form"
              novalidate
              onSubmit={(e) => {
                e.preventDefault();
                void submit(e.currentTarget);
              }}
            >
              <AuthHeading
                title={t().title(found().projectName)}
                note={found().role === "member" ? t().asMember : t().asGuest}
              />
              <TextField
                size="auth"
                name="name"
                autocomplete="name"
                spellcheck={false}
                label={t().name}
                maxLength={personNameMax}
                value={name()}
                onChange={setName}
                error={errors().name}
              />
              <TextField
                size="auth"
                name="email"
                type="email"
                autocomplete="email"
                label={t().email}
                maxLength={emailMax}
                value={email()}
                onChange={setEmail}
                error={errors().email}
              />
              <TextField
                size="auth"
                name="password"
                type="password"
                autocomplete="new-password"
                label={t().password}
                maxLength={passwordMax}
                value={password()}
                onChange={setPassword}
                error={errors().password}
              />
              <Show when={message()}>{(text) => <FormError>{text()}</FormError>}</Show>
              <Button variant="primary" size="auth" full type="submit" aria-disabled={sending()} aria-busy={sending()}>
                {t().submit}
              </Button>
            </form>
          )}
        </Match>
      </Switch>
      <Region />
    </AuthLayout>
  );
}

export type SetupProps = {
  api: Api;
  mode: "shared" | "local";
  /** Local only: the name in the repository's project.json, when someone else began the project there. */
  projectName: string | null;
  /** The account exists (or someone else made the first one meanwhile): the admin looks again and opens. */
  onDone: () => void;
  /**
   * The server's state changed since the screen asked (the project.json went away): look again, staying here. False
   * when the server could not be asked.
   */
  onRecheck: () => Promise<boolean>;
};

/** はじめる: the first account, which owns the project (design-spec 6.8). */
export function Setup(props: SetupProps) {
  const words = useWords();
  const t = () => words.t.auth.setup;
  const local = () => props.mode === "local";
  // Pulled with the repository: the project is there already, and only the name is asked (ADR-025).
  const existing = () => local() && props.projectName !== null;
  const [projectName, setProjectName] = createSignal("");
  const [name, setName] = createSignal("");
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [errors, setErrors] = createSignal<Errors>({});
  const [message, setMessage] = createSignal<string | null>(null);
  const [sending, setSending] = createSignal(false);

  async function submit(form: HTMLFormElement) {
    if (sending()) return;
    setMessage(null);
    const found = check(
      {
        ...(existing() ? {} : { projectName: projectName() }),
        name: name(),
        ...(local() ? {} : { email: email(), password: password() }),
      },
      words.t,
    );
    setErrors(found);
    if (Object.keys(found).length > 0) return queueMicrotask(() => focusFirstError(form));
    setSending(true);
    try {
      if (local()) {
        await props.api.auth.setupLocal(existing() ? { name: name() } : { projectName: projectName(), name: name() });
      } else {
        await props.api.auth.setup({ projectName: projectName(), name: name(), email: email(), password: password() });
      }
      props.onDone();
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === "ALREADY_SET_UP") return props.onDone();
      // Only the name was asked, for the project in the repository; without it the server needs a project name.
      if (reason === "VALIDATION" && existing()) {
        setErrors({ projectName: words.t.admin.settings.projectNameRequired });
        if (await props.onRecheck()) queueMicrotask(() => focusFirstError(form));
        return;
      }
      setMessage(formError(error, words.t, "could not set up the project"));
    } finally {
      setSending(false);
    }
  }

  const title = (): JSX.Element => (
    <>
      {t().title[0]}
      <span translate="no">{productName}</span>
      {t().title[1]}
    </>
  );

  return (
    <AuthLayout>
      <form
        class="wt-auth__form"
        novalidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit(e.currentTarget);
        }}
      >
        <AuthHeading project={existing() ? (props.projectName ?? undefined) : undefined} title={title()} />
        <Show when={!existing()}>
          <TextField
            size="auth"
            name="projectName"
            autocomplete="off"
            label={t().projectName}
            maxLength={projectNameMax}
            value={projectName()}
            onChange={setProjectName}
            error={errors().projectName}
          />
        </Show>
        <TextField
          size="auth"
          name="name"
          autocomplete="name"
          spellcheck={false}
          label={t().name}
          maxLength={personNameMax}
          value={name()}
          onChange={setName}
          error={errors().name}
        />
        <Show when={!local()}>
          <TextField
            size="auth"
            name="email"
            type="email"
            autocomplete="email"
            label={t().email}
            maxLength={emailMax}
            value={email()}
            onChange={setEmail}
            error={errors().email}
          />
          <TextField
            size="auth"
            name="password"
            type="password"
            autocomplete="new-password"
            label={t().password}
            maxLength={passwordMax}
            value={password()}
            onChange={setPassword}
            error={errors().password}
          />
        </Show>
        <Show when={message()}>{(text) => <FormError>{text()}</FormError>}</Show>
        <Button variant="primary" size="auth" full type="submit" aria-disabled={sending()} aria-busy={sending()}>
          {t().submit}
        </Button>
      </form>
    </AuthLayout>
  );
}
