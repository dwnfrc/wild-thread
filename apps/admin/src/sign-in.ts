// Better Auth's two endpoints the admin uses (02-01, section 5): sign-in and sign-out. Their errors come in Better
// Auth's shape ({ code, message }), mapped here to the sign-in screen's states (design-spec 6.7).

export type SignInResult = "ok" | "invalid" | "removed" | "limited" | "unreachable";

export async function signIn(email: string, password: string): Promise<SignInResult> {
  let res: Response;
  try {
    res = await fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    return "unreachable";
  }
  if (res.ok) return "ok";
  if (res.status === 429) return "limited";
  const body: unknown = await res.json().catch(() => null);
  const code = typeof body === "object" && body !== null && "code" in body ? body.code : null;
  if (code === "ACCOUNT_REMOVED") return "removed";
  if (code === "RATE_LIMITED") return "limited";
  if (res.status >= 500) return "unreachable";
  return "invalid";
}

/** True once the server has ended the session (the cookie is gone); false when it could not be asked. */
export async function signOut(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    if (res.ok) return true;
    console.error(`[wild-thread] sign-out failed: HTTP ${res.status}`);
    return false;
  } catch (error) {
    console.error("[wild-thread] sign-out failed", error);
    return false;
  }
}
