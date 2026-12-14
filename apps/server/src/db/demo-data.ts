// Demo data of docs/design-spec.md, section 8. Times follow the mocks (docs/mocks/comment-list.html).

export type DemoPerson = "kato" | "sato" | "tanaka";

export type DemoUser = { name: string; email: string; role: "owner" | "member" | "guest"; createdAt: string };

export type DemoThread = {
  pagePath: string;
  anchor: {
    kind: "element" | "text";
    selector: string;
    text: string;
    prefix: string | null;
    suffix: string | null;
  };
  anchorStatus: "found" | "lost";
  lostAt: string | null;
  resolved: { by: DemoPerson; at: string } | null;
  /** Oldest first; the first one is the thread's first comment. */
  comments: { by: DemoPerson; at: string; body: string }[];
  /** Has the screenshot demo-screenshot.webp (seed.ts): the place as it was when the comment was made. */
  screenshot?: true;
};

export const demoProjectName = "サイトリニューアル";
export const demoCreatedAt = "2026-12-01T10:00:00+09:00";
/** When the anchors were last restored; after every comment below. */
export const demoAnchorCheckedAt = "2026-12-06T11:30:00+09:00";

export const demoSiteUrls = ["http://localhost:5173", "https://staging.example.com", "https://*-myteam.vercel.app"];
/** The local mode registers only addresses of this PC (ADR-024). */
export const demoLocalSiteUrls = ["http://localhost:5173"];

export const demoUsers: Record<DemoPerson, DemoUser> = {
  kato: { name: "加藤", email: "kato@example.com", role: "owner", createdAt: demoCreatedAt },
  sato: { name: "佐藤", email: "sato@example.com", role: "member", createdAt: "2026-12-01T10:30:00+09:00" },
  tanaka: { name: "田中", email: "tanaka@client.example.jp", role: "guest", createdAt: "2026-12-02T09:00:00+09:00" },
};

// Selectors and quotes are taken from fixtures/host-site, following ADR-010. Quotes and their context are the page
// text with whitespace collapsed. The two lost anchors point at text the page no longer has.
export const demoThreads: DemoThread[] = [
  {
    pagePath: "/pricing",
    anchor: { kind: "element", selector: "#cta-standard", text: "申し込みはこちら", prefix: null, suffix: null },
    anchorStatus: "found",
    lostAt: null,
    resolved: null,
    comments: [
      {
        by: "kato",
        at: "2026-12-06T10:20:00+09:00",
        body: "ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。",
      },
      { by: "sato", at: "2026-12-06T11:02:00+09:00", body: "「14日間無料で試す」でどうでしょう" },
    ],
  },
  {
    pagePath: "/pricing",
    anchor: {
      kind: "element",
      selector: "#plan-table",
      text: "フリースタンダードチーム メンバー3人10人無制限 ノート100件無制限無制限 年額¥0¥9,800¥24,000",
      prefix: null,
      suffix: null,
    },
    anchorStatus: "found",
    lostAt: null,
    resolved: null,
    comments: [{ by: "tanaka", at: "2026-12-06T09:41:00+09:00", body: "The yearly plan price looks wrong." }],
  },
  {
    pagePath: "/pricing",
    anchor: {
      kind: "text",
      selector: "body > main:nth-of-type(1) > section:nth-of-type(1) > div:nth-of-type(2) > span:nth-of-type(2)",
      text: "年額なら2か月分お得",
      prefix: "数に合わせて選べます。プランはいつでも変更できます。 月額年額 ",
      suffix: " フリー ¥0/ 月 メンバー3人までノート100件まで共有リン",
    },
    anchorStatus: "lost",
    lostAt: "2026-12-06T09:00:00+09:00",
    resolved: null,
    screenshot: true,
    comments: [
      { by: "tanaka", at: "2026-12-04T16:40:00+09:00", body: "割引は2か月分ではなく1か月分です" },
      { by: "sato", at: "2026-12-05T09:12:00+09:00", body: "確認します" },
      { by: "kato", at: "2026-12-05T13:30:00+09:00", body: "次の更新で直します" },
    ],
  },
  {
    pagePath: "/",
    anchor: { kind: "element", selector: "#hero-title", text: "チームのメモを、ひとつに", prefix: null, suffix: null },
    anchorStatus: "found",
    lostAt: null,
    resolved: null,
    comments: [{ by: "sato", at: "2026-12-05T12:02:00+09:00", body: "見出しの上の余白が狭い" }],
  },
  {
    pagePath: "/",
    anchor: {
      kind: "text",
      selector: "body > main:nth-of-type(1) > section:nth-of-type(2) > h2:nth-of-type(1)",
      text: "3つの特長",
      prefix: "なら、チームのメモをひとつの場所で書いて、すぐに共有できます。 ",
      suffix: " すぐに書ける開いたらすぐに書き始められるエディタ。 まとめて探",
    },
    anchorStatus: "found",
    lostAt: null,
    resolved: { by: "kato", at: "2026-12-04T10:06:00+09:00" },
    comments: [
      { by: "tanaka", at: "2026-12-03T11:20:00+09:00", body: "4つでは？" },
      { by: "kato", at: "2026-12-04T10:05:00+09:00", body: "直しました" },
    ],
  },
  {
    pagePath: "/",
    anchor: {
      kind: "element",
      selector: "body > footer:nth-of-type(1) > div:nth-of-type(1) > a:nth-of-type(3)",
      text: "利用規約",
      prefix: null,
      suffix: null,
    },
    anchorStatus: "lost",
    lostAt: "2026-12-03T09:25:00+09:00",
    resolved: { by: "sato", at: "2026-12-03T09:31:00+09:00" },
    comments: [
      { by: "sato", at: "2026-12-02T17:44:00+09:00", body: "リンク切れ" },
      { by: "sato", at: "2026-12-03T09:30:00+09:00", body: "直しました" },
    ],
  },
];
