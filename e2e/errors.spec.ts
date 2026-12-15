// The least the server and the admin must do when something is wrong (design-spec 6.3, 6.7; 02-01 sections 7, 8):
// refuse a request without a sign-in (shared) or from outside this PC (local), and say so when the server cannot be
// reached. Runs against the dev server in either mode; each test says which mode it is about.
import { type APIRequestContext, type BrowserContext, expect, test } from "@playwright/test";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
test.use({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });

async function modeOf(request: APIRequestContext): Promise<"shared" | "local"> {
  const res = await request.post(`${admin}/rpc/site/check`, { data: {}, headers: { origin: hostSite } });
  return ((await res.json()) as { json: { mode: "shared" | "local" } }).json.mode;
}

type Refusal = { json?: { status: number; data: { reason: string } }; data?: { reason: string } };
const reasonOf = async (res: { json(): Promise<unknown> }) => {
  const body = (await res.json()) as Refusal;
  return body.json?.data.reason ?? body.data?.reason;
};

/** Nothing may leave this PC: the demo's site URLs include real hosting domains (https://*-myteam.vercel.app). */
async function stayLocal(context: BrowserContext) {
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
}

let mode: "shared" | "local";
test.beforeAll(async ({ request }) => {
  mode = await modeOf(request);
});
test.beforeEach(async ({ context }) => {
  await stayLocal(context);
});

test("共有：ログインしていない要求は、ページからも管理画面からも NOT_SIGNED_IN で断る", async ({ request }) => {
  test.skip(mode === "local", "ローカルにはログインがない");
  for (const origin of [hostSite, admin]) {
    const res = await request.post(`${admin}/rpc/thread/list`, {
      data: { json: { status: "all" } },
      headers: { origin },
    });
    expect([origin, res.status(), await reasonOf(res)]).toEqual([origin, 401, "NOT_SIGNED_IN"]);
  }
  const forged = await request.post(`${admin}/rpc/thread/list`, {
    data: { json: { status: "all" } },
    headers: { origin: hostSite, authorization: "Bearer not-a-token" },
  });
  expect([forged.status(), await reasonOf(forged)]).toEqual([401, "NOT_SIGNED_IN"]);
  const shot = await request.get(`${admin}/screenshots/${crypto.randomUUID()}.webp`);
  expect([shot.status(), await reasonOf(shot)]).toEqual([401, "NOT_SIGNED_IN"]);
});

test("共有：ログインしていなければ、管理画面のどの URL もログインに送る", async ({ page }) => {
  test.skip(mode === "local", "ローカルにはログインがない");
  for (const path of ["/comments", "/settings"]) {
    await page.goto(`${admin}${path}`);
    await page.waitForURL(/\/login/);
    await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  }
});

test("ローカル：その PC 以外のオリジンや名前から来た要求は、LOCAL_ONLY で断る（ADR-024）", async ({ request }) => {
  test.skip(mode === "shared", "ローカルの決まり");
  for (const origin of ["http://localhost.example.com", "http://127.0.0.1.nip.io:4320", "null"]) {
    const res = await request.post(`${admin}/rpc/thread/list`, {
      data: { json: { status: "all" } },
      headers: { origin },
    });
    expect([origin, res.status(), await reasonOf(res)]).toEqual([origin, 403, "LOCAL_ONLY"]);
  }
  // A page of a name that points at this PC (DNS rebinding) sends that name as the Host. Asked of the server's own
  // port: in development the admin's port is Vite's, which turns such a Host away before the server sees it.
  const server = `http://localhost:${process.env.PORT ?? 4311}`;
  const rebound = await request.post(`${server}/rpc/thread/list`, {
    data: { json: { status: "all" } },
    headers: { host: "rebind.example:4310", origin: "http://rebind.example:4310" },
  });
  expect([rebound.status(), await reasonOf(rebound)]).toEqual([403, "LOCAL_ONLY"]);
  const fromHere = await request.post(`${admin}/rpc/thread/list`, {
    data: { json: { status: "all" } },
    headers: { origin: hostSite },
  });
  expect(fromHere.status()).toBe(200);
});

test("管理画面を開いてサーバーにつながらなければ「サーバーに接続できません」と再試行。戻れば再試行で進む（6.7）", async ({
  page,
}) => {
  await page.route(`${admin}/rpc/**`, (route) => route.abort("connectionrefused"));
  await page.goto(`${admin}/comments`);
  await expect(page.getByRole("alert")).toHaveText("サーバーに接続できません");
  await page.unroute(`${admin}/rpc/**`);
  await page.getByRole("button", { name: "再試行" }).click();
  if (mode === "shared") {
    await page.waitForURL(/\/login/);
    await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  } else {
    await expect(page.locator(".wt-admin__count")).toHaveText("未解決 4件");
  }
});
