// P2 (印とフォーム) with the sign-in form's parts, as in docs/mocks/login.png. ?error=1 shows the form's error line.
import { AuthHeading, AuthLayout, Button, FormError, TextField, useWords } from "@wild-thread/ui";
import { mountPage, query } from "./setup";

function Login() {
  const words = useWords();
  const t = () => words.t.auth.login;
  return (
    <AuthLayout>
      {/* novalidate: the screens show their own words (design-spec 6.11), not the browser's. */}
      <form class="wt-auth__form" novalidate onSubmit={(e) => e.preventDefault()}>
        <AuthHeading project="サイトリニューアル" title={t().title} />
        <TextField
          size="auth"
          name="email"
          type="email"
          autocomplete="email"
          label={t().email}
          defaultValue="kato@example.com"
        />
        <TextField
          size="auth"
          name="password"
          type="password"
          autocomplete="current-password"
          label={t().password}
          defaultValue="password"
        />
        {query.get("error") === "1" && <FormError>{t().invalid}</FormError>}
        <Button variant="primary" size="auth" full type="submit">
          {t().submit}
        </Button>
      </form>
    </AuthLayout>
  );
}

mountPage(() => <Login />);
