import { ORPCError } from "@orpc/client";
import type { AgentKey, User } from "@wild-thread/contract";
import { formatDate, formatDateTime } from "@wild-thread/i18n";
import { afterEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";
import type { Api } from "./api";
import { mount, settle } from "./test-utils";

const owner: User = { id: "u1", name: "加藤", email: "kato@example.com", role: "owner" };
const now = "2026-12-06T10:00:00.000Z";
const failure = (code: string, reason: string) => new ORPCError(code, { data: { reason, requestId: "r" } });

function fakeApi(mode: "shared" | "local" = "shared") {
  const project = {
    name: "サイトリニューアル",
    urls: [
      { id: 1, url: "http://localhost:5173" },
      { id: 2, url: "https://*-myteam.vercel.app" },
    ],
    invites:
      mode === "shared"
        ? [
            { role: "member" as const, url: "http://localhost:4310/invite/m" },
            { role: "guest" as const, url: "http://localhost:4310/invite/g" },
          ]
        : [],
    members: [
      { id: "u1", name: "加藤", email: "kato@example.com", role: "owner" as const },
      ...(mode === "shared"
        ? [{ id: "u3", name: "田中", email: "tanaka@client.example.jp", role: "guest" as const }]
        : []),
    ],
    agentKeys: [] as AgentKey[],
  };
  return {
    project,
    api: {
      site: {
        check: async () => ({
          server: "wild-thread" as const,
          version: "0.1.0",
          mode,
          projectName: project.name,
          needsSetup: false,
          siteUrls: project.urls.map((u) => u.url),
        }),
      },
      auth: { me: async () => ({ user: owner }) },
      project: {
        get: vi.fn(async () => structuredClone(project)),
        rename: vi.fn(async ({ name }: { name: string }) => {
          project.name = name.trim();
          return { name: project.name };
        }),
        addUrl: vi.fn(async ({ url }: { url: string }) => {
          const site = { id: 9, url };
          project.urls.push(site);
          return site;
        }),
        removeUrl: vi.fn(async ({ id }: { id: number }) => {
          project.urls = project.urls.filter((u) => u.id !== id);
          return { ok: true as const };
        }),
        reissueInvite: vi.fn(async ({ role }: { role: "member" | "guest" }) => ({ role, url: "x" })),
        removeMember: vi.fn(async ({ userId }: { userId: string }) => {
          project.members = project.members.filter((m) => m.id !== userId);
          return { ok: true as const };
        }),
        issueAgentKey: vi.fn(async ({ name }: { name: string }) => {
          const agentKey = { id: 20 + project.agentKeys.length, name: name.trim(), createdAt: now, lastUsedAt: null };
          project.agentKeys = [agentKey, ...project.agentKeys];
          return { agentKey, key: `wta_${agentKey.id}` };
        }),
        removeAgentKey: vi.fn(async ({ id }: { id: number }) => {
          project.agentKeys = project.agentKeys.filter((k) => k.id !== id);
          return { ok: true as const };
        }),
      },
    },
  };
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function start(api: unknown) {
  history.replaceState(null, "", "/settings");
  // The router read the URL when it was first imported; a browser reloads it with every page, a test does not.
  window.dispatchEvent(new PopStateEvent("popstate"));
  const m = mount(() => <App api={api as Api} />);
  cleanup = m.dispose;
  await settle();
  return m.container;
}

const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === name);
const section = (root: ParentNode, title: string) =>
  [...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === title);
const input = (root: ParentNode, name: string) => root.querySelector<HTMLInputElement>(`input[name="${name}"]`);

async function type(el: HTMLInputElement | null, value: string) {
  if (!el) throw new Error("no input");
  el.value = value;
  el.dispatchEvent(new InputEvent("input", { bubbles: true }));
  await settle();
}

describe("設定（design-spec 6.4）", () => {
  test("プロジェクト名、サイトの URL（* は藍）、招待リンク、メンバー（オーナーは削除できない）が並ぶ", async () => {
    const root = await start(fakeApi().api);
    expect(input(root, "projectName")?.value).toBe("サイトリニューアル");
    const urls = section(root, "サイトの URL");
    expect(urls?.querySelectorAll("li")).toHaveLength(2);
    expect(urls?.querySelector(".wt-settings__wild")?.textContent).toBe("*");
    expect(section(root, "招待リンク")?.textContent).toContain("http://localhost:4310/invite/m");
    const members = [...(section(root, "メンバー")?.querySelectorAll("li") ?? [])];
    expect(members[0]?.textContent).toContain("オーナー");
    expect(members[0]?.querySelector("button")).toBeNull();
    expect(members[1]?.textContent).toContain("削除");
  });

  test("サイトの URL が0件なら「サイトの URL がありません」。メンバーがオーナーだけなら、その1行だけ", async () => {
    const { api, project } = fakeApi();
    project.urls = [];
    project.members = project.members.filter((m) => m.role === "owner");
    const root = await start(api);
    const urls = section(root, "サイトの URL");
    expect(urls?.querySelectorAll("li")).toHaveLength(0);
    expect(urls?.textContent).toContain("サイトの URL がありません");
    const members = [...(section(root, "メンバー")?.querySelectorAll("li") ?? [])];
    expect(members).toHaveLength(1);
    expect(members[0]?.textContent).toContain("加藤");
    expect(members[0]?.textContent).toContain("オーナー");
    expect(members[0]?.querySelector("button")).toBeNull();
  });

  test("プロジェクト名が空なら保存せず、保存できたらヘッダーの名前が変わる", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    await type(input(root, "projectName"), "  ");
    button(root, "保存")[0]?.click();
    await settle();
    expect(api.project.rename).not.toHaveBeenCalled();
    expect(section(root, "プロジェクト名")?.textContent).toContain("プロジェクト名を入れてください");
    await type(input(root, "projectName"), "新しい名前");
    button(root, "保存")[0]?.click();
    await settle();
    expect(api.project.rename).toHaveBeenCalledWith({ name: "新しい名前" });
    expect(root.querySelector(".wt-admin__project")?.textContent).toBe("新しい名前");
    expect(root.querySelector('[role="status"].wt-visually-hidden')?.textContent).toBe("保存しました");
  });

  test("保存できなかったら、その項目のそばに「保存できませんでした」", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    api.project.rename.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    button(root, "保存")[0]?.click();
    await settle();
    expect(section(root, "プロジェクト名")?.querySelector(".wt-result")?.textContent).toBe("保存できませんでした");
  });

  test("URL の形が違えば欄を赤くして「URL の形が正しくありません」、重複は「すでに登録されています」", async () => {
    const { api } = fakeApi();
    api.project.addUrl.mockImplementationOnce(async () => {
      throw failure("BAD_REQUEST", "INVALID_URL");
    });
    const root = await start(api);
    await type(input(root, "url"), "staging.example");
    button(root, "追加")[0]?.click();
    await settle();
    expect(input(root, "url")?.getAttribute("aria-invalid")).toBe("true");
    expect(section(root, "サイトの URL")?.textContent).toContain("URL の形が正しくありません");
    expect(document.activeElement).toBe(input(root, "url"));
    api.project.addUrl.mockImplementationOnce(async () => {
      throw failure("CONFLICT", "DUPLICATE_URL");
    });
    button(root, "追加")[0]?.click();
    await settle();
    expect(section(root, "サイトの URL")?.textContent).toContain("すでに登録されています");
  });

  test("追加すると一覧に加わる", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    await type(input(root, "url"), "https://staging.example.com");
    button(root, "追加")[0]?.click();
    await settle();
    expect(section(root, "サイトの URL")?.querySelectorAll("li")).toHaveLength(3);
    expect(input(root, "url")?.value).toBe("");
  });

  test("サイトの URL の削除は確かめてから行う", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    section(root, "サイトの URL")?.querySelector("button")?.click();
    await settle();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("http://localhost:5173 を削除しますか？");
    expect(api.project.removeUrl).not.toHaveBeenCalled();
    button(dialog ?? document, "削除")[0]?.click();
    await settle();
    expect(api.project.removeUrl).toHaveBeenCalledWith({ id: 1 });
    expect(section(root, "サイトの URL")?.querySelectorAll("li")).toHaveLength(1);
  });

  test("招待リンクをコピーするとその行に「コピーしました」、できなければ「コピーできませんでした」", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const root = await start(fakeApi().api);
    const rows = section(root, "招待リンク")?.querySelectorAll("li") ?? [];
    button(rows[0] ?? root, "コピー")[0]?.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith("http://localhost:4310/invite/m");
    expect(rows[0]?.textContent).toContain("コピーしました");
    expect(rows[1]?.textContent).not.toContain("コピーしました");
    vi.spyOn(console, "error").mockImplementation(() => {});
    writeText.mockImplementationOnce(async () => {
      throw new DOMException("refused", "NotAllowedError");
    });
    button(rows[1] ?? root, "コピー")[0]?.click();
    await settle();
    expect(rows[1]?.textContent).toContain("コピーできませんでした");
    // The whole link, to copy by hand.
    expect(rows[1]?.querySelector(".wt-settings__link--whole")).not.toBeNull();
    expect(rows[1]?.querySelector(".wt-settings__copied--failed")).not.toBeNull();
  });

  test("読み込めなければ「読み込めませんでした」と再試行", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    const real = api.project.get.getMockImplementation();
    api.project.get.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    expect(root.querySelector(".wt-inbox__notice")?.textContent).toContain("読み込めませんでした");
    if (real) api.project.get.mockImplementation(real);
    button(root, "再試行")[0]?.click();
    await settle();
    expect(input(root, "projectName")?.value).toBe("サイトリニューアル");
  });

  test("読み込みのあいだは、中身のない面を出す", async () => {
    const { api, project } = fakeApi();
    let answer: (value: typeof project) => void = () => {};
    api.project.get.mockImplementationOnce(() => new Promise<typeof project>((resolve) => (answer = resolve)));
    const root = await start(api);
    expect(root.querySelector('.wt-inbox__notice[aria-busy="true"]')).not.toBeNull();
    expect(input(root, "projectName")).toBeNull();
    answer(structuredClone(project));
    await settle();
    expect(input(root, "projectName")?.value).toBe("サイトリニューアル");
  });

  test("プロジェクト名の誤りは、入力すると消える", async () => {
    const root = await start(fakeApi().api);
    await type(input(root, "projectName"), "");
    button(root, "保存")[0]?.click();
    await settle();
    expect(input(root, "projectName")?.getAttribute("aria-invalid")).toBe("true");
    await type(input(root, "projectName"), "新");
    expect(input(root, "projectName")?.getAttribute("aria-invalid")).not.toBe("true");
  });

  test("行のボタンは、行の名前を続けて読む（design-spec 6.10）", async () => {
    const root = await start(fakeApi().api);
    const name = (el: Element | null | undefined) =>
      (el?.getAttribute("aria-labelledby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent)
        .join(" ");
    expect(name(section(root, "サイトの URL")?.querySelector("button"))).toBe("削除 http://localhost:5173");
    const invite = section(root, "招待リンク")?.querySelectorAll("li")[1];
    expect(name(button(invite ?? root, "コピー")[0])).toBe("コピー ゲスト用");
    expect(name(button(invite ?? root, "再発行")[0])).toBe("再発行 ゲスト用");
    const member = section(root, "メンバー")?.querySelectorAll("li")[1];
    expect(name(member?.querySelector("button"))).toBe("削除 田中 tanaka@client.example.jp");
  });

  test("再発行すると、その行が新しいリンクになり、フォーカスは「再発行」に戻り、「コピーしました」は消える", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async () => {} } });
    const { api } = fakeApi();
    api.project.reissueInvite.mockImplementationOnce(async ({ role }) => ({
      role,
      url: "http://localhost:4310/invite/new",
    }));
    const root = await start(api);
    const row = () => section(root, "招待リンク")?.querySelectorAll("li")[1];
    button(row() ?? root, "コピー")[0]?.click();
    await settle();
    expect(row()?.textContent).toContain("コピーしました");
    const reissue = button(row() ?? root, "再発行")[0];
    reissue?.focus();
    reissue?.click();
    await settle();
    button(document.querySelector('[role="alertdialog"]') ?? document, "再発行")[0]?.click();
    await settle();
    expect(api.project.reissueInvite).toHaveBeenCalledWith({ role: "guest" });
    expect(api.project.get).toHaveBeenCalledTimes(1);
    expect(row()?.textContent).toContain("http://localhost:4310/invite/new");
    expect(row()?.textContent).not.toContain("コピーしました");
    expect(button(row() ?? root, "再発行")[0]).toBe(reissue);
    expect(document.activeElement).toBe(reissue);
  });

  test("メンバーを削除すると行が消え、「削除しました」と読み上げる", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    section(root, "メンバー")?.querySelectorAll("li")[1]?.querySelector("button")?.click();
    await settle();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("田中さんをプロジェクトから削除しますか？");
    button(dialog ?? document, "削除")[0]?.click();
    await settle();
    expect(api.project.removeMember).toHaveBeenCalledWith({ userId: "u3" });
    expect(section(root, "メンバー")?.querySelectorAll("li")).toHaveLength(1);
    expect(root.querySelector('[role="status"].wt-visually-hidden')?.textContent).toBe("削除しました");
  });

  test("削除できなかったら、その項目のそばに「保存できませんでした」を出し、行は残す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    api.project.removeMember.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    section(root, "メンバー")?.querySelectorAll("li")[1]?.querySelector("button")?.click();
    await settle();
    button(document.querySelector('[role="alertdialog"]') ?? document, "削除")[0]?.click();
    await settle();
    expect(section(root, "メンバー")?.querySelectorAll("li")).toHaveLength(2);
    expect(section(root, "メンバー")?.querySelector(".wt-result")?.textContent).toBe("保存できませんでした");
  });

  test("ローカル：招待リンク、メンバー、URL の追加がなく、削除は確かめずに行う（ADR-024）", async () => {
    const { api } = fakeApi("local");
    const root = await start(api);
    expect(section(root, "招待リンク")).toBeUndefined();
    expect(section(root, "メンバー")).toBeUndefined();
    expect(input(root, "url")).toBeNull();
    section(root, "サイトの URL")?.querySelector("button")?.click();
    await settle();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(api.project.removeUrl).toHaveBeenCalledWith({ id: 1 });
    expect(section(root, "サイトの URL")?.querySelectorAll("li")).toHaveLength(1);
  });
});

/** An element's name as screen readers get it from aria-labelledby. */
const labelOf = (el: Element | null | undefined) =>
  (el?.getAttribute("aria-labelledby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent)
    .join(" ");

describe("設定の「AI エージェント」（design-spec 6.4）", () => {
  const agents = (root: ParentNode) => {
    const found = section(root, "AI エージェント");
    if (!found) throw new Error("no section for agents");
    return found;
  };
  const dates = {
    claude: "2026-12-06T03:00:00.000Z",
    used: "2026-12-06T05:05:00.000Z",
    codex: "2026-12-05T03:00:00.000Z",
  };
  const withKeys = () => {
    const fake = fakeApi();
    fake.project.agentKeys = [
      { id: 12, name: "Claude Code", createdAt: dates.claude, lastUsedAt: dates.used },
      { id: 11, name: "Codex", createdAt: dates.codex, lastUsedAt: null },
    ];
    return fake;
  };
  const issue = async (root: ParentNode, name: string) => {
    await type(input(root, "agentName"), name);
    button(root, "発行")[0]?.click();
    await settle();
  };
  const stubClipboard = (writeText: (text: string) => Promise<void>) =>
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });

  test("キーがなければ「キーがありません」と入力欄だけで、使い方の説明は出さない", async () => {
    const root = await start(fakeApi().api);
    expect(agents(root).textContent).toContain("キーがありません");
    expect(agents(root).querySelectorAll("li")).toHaveLength(0);
    expect(input(root, "agentName")?.placeholder).toBe("エージェントの名前");
    expect(agents(root).textContent).not.toContain("使い方の説明");
    expect(agents(root).querySelector("fieldset")).toBeNull();
  });

  test("名前、発行日、最終使用を並べる。削除は、名前と発行日まで読む", async () => {
    const root = await start(withKeys().api);
    const rows = [...agents(root).querySelectorAll("li")];
    const texts = (row: Element | undefined) => [...(row?.querySelectorAll("b, .wt-settings__used > span") ?? [])];
    expect(texts(rows[0]).map((el) => el.textContent)).toEqual([
      "Claude Code",
      `${formatDate("ja", new Date(dates.claude))} に発行`,
      `最終使用 ${formatDateTime("ja", new Date(dates.used))}`,
    ]);
    expect(texts(rows[1]).at(-1)?.textContent).toBe("未使用");
    expect(labelOf(rows[0]?.querySelector("button"))).toBe(
      `削除 Claude Code ${formatDate("ja", new Date(dates.claude))} に発行`,
    );
  });

  test("発行するとキーを一覧の上に出し、欄を空にして、フォーカスを注意付きの「コピー」に移す", async () => {
    const { api } = withKeys();
    const root = await start(api);
    await issue(root, "  Cursor ");
    expect(api.project.issueAgentKey).toHaveBeenCalledWith({ name: "  Cursor " });
    const panel = agents(root).querySelector("fieldset");
    expect(panel?.getAttribute("aria-label")).toBe("発行したキー");
    expect(panel?.textContent).toContain("このキーは再表示できません。コピーして保管してください。");
    expect(panel?.textContent).toContain("wta_22");
    expect(panel?.nextElementSibling?.tagName).toBe("UL");
    expect([...agents(root).querySelectorAll("li b")].map((b) => b.textContent)).toEqual([
      "Cursor",
      "Claude Code",
      "Codex",
    ]);
    expect(input(root, "agentName")?.value).toBe("");
    const copy = panel?.querySelector("button");
    expect(document.activeElement).toBe(copy);
    expect(labelOf(copy)).toBe("コピー キー");
    expect(document.getElementById(copy?.getAttribute("aria-describedby") ?? "")?.textContent).toContain(
      "再表示できません",
    );

    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    copy?.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith("wta_22");
    expect(panel?.textContent).toContain("コピーしました");

    // The next key takes its place, without the last one's 「コピーしました」.
    await issue(root, "Cursor");
    expect(agents(root).querySelectorAll("fieldset")).toHaveLength(1);
    expect(agents(root).querySelector("fieldset")?.textContent).toContain("wta_23");
    expect(agents(root).textContent).not.toContain("コピーしました");
  });

  test("画面を離れたらキーを忘れる（ブラウザの「戻る」で、また出さない）", async () => {
    const root = await start(withKeys().api);
    await issue(root, "Cursor");
    expect(agents(root).textContent).toContain("wta_22");
    window.dispatchEvent(new Event("pagehide"));
    await settle();
    expect(agents(root).textContent).not.toContain("wta_");
    expect(agents(root).querySelector("fieldset")).toBeNull();
    expect(agents(root).querySelectorAll("li")).toHaveLength(3);
  });

  test("発行の返事を待つ間にほかの欄や確認に移っていたら、フォーカスを動かさない", async () => {
    const { api } = withKeys();
    let answer = () => {};
    const send = api.project.issueAgentKey.getMockImplementation();
    api.project.issueAgentKey.mockImplementation(async (input) => {
      await new Promise<void>((done) => {
        answer = done;
      });
      if (!send) throw new Error("no fake to answer with");
      return send(input);
    });
    const root = await start(api);
    await issue(root, "Cursor");
    const projectName = input(root, "projectName");
    projectName?.focus();
    expect(document.activeElement).toBe(projectName);
    answer();
    await settle();
    expect(agents(root).textContent).toContain("wta_22");
    expect(document.activeElement).toBe(projectName);
  });

  test("名前が空なら発行せず、欄を赤くして「名前を入れてください」。入力すると消える", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    await issue(root, "  ");
    expect(api.project.issueAgentKey).not.toHaveBeenCalled();
    expect(input(root, "agentName")?.getAttribute("aria-invalid")).toBe("true");
    expect(agents(root).textContent).toContain("名前を入れてください");
    expect(document.activeElement).toBe(input(root, "agentName"));
    await type(input(root, "agentName"), "C");
    expect(agents(root).textContent).not.toContain("名前を入れてください");
  });

  test("発行できなければ「保存できませんでした」を出し、名前は残す。次に発行できれば消える", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    api.project.issueAgentKey.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    await issue(root, "Claude Code");
    expect(agents(root).querySelector(".wt-result")?.textContent).toBe("保存できませんでした");
    expect(input(root, "agentName")?.value).toBe("Claude Code");
    expect(agents(root).querySelector("fieldset")).toBeNull();
    button(root, "発行")[0]?.click();
    await settle();
    expect(agents(root).querySelector(".wt-result")?.textContent).toBe("");
    expect(agents(root).querySelectorAll("li")).toHaveLength(1);
  });

  test("削除は確かめてから行い、フォーカスは見出しに移る。そのキーを出していれば、それも消える", async () => {
    const { api } = withKeys();
    const root = await start(api);
    await issue(root, "Cursor");
    const remove = agents(root).querySelector("li button") as HTMLButtonElement;
    remove.focus();
    remove.click();
    await settle();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("Cursor のキーを削除しますか？");
    expect(dialog?.textContent).toContain(
      `${formatDate("ja", new Date(now))} に発行したキーです。このキーではコメントの閲覧と返信ができなくなります。書いた返信は残ります。`,
    );
    button(dialog ?? document, "削除")[0]?.click();
    await settle();
    expect(api.project.removeAgentKey).toHaveBeenCalledWith({ id: 22 });
    expect(agents(root).querySelectorAll("li")).toHaveLength(2);
    expect(agents(root).querySelector("fieldset")).toBeNull();
    expect(root.querySelector('[role="status"].wt-visually-hidden')?.textContent).toBe("削除しました");
    expect(document.activeElement).toBe(agents(root).querySelector("h2"));
  });

  test("削除できなければ「保存できませんでした」を出し、行は残す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = withKeys();
    api.project.removeAgentKey.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    agents(root).querySelector<HTMLButtonElement>("li button")?.click();
    await settle();
    button(document.querySelector('[role="alertdialog"]') ?? document, "削除")[0]?.click();
    await settle();
    expect(agents(root).querySelector(".wt-result")?.textContent).toBe("保存できませんでした");
    expect(agents(root).querySelectorAll("li")).toHaveLength(2);
    // The failure goes with the next thing the owner does, sent or not.
    button(root, "発行")[0]?.click();
    await settle();
    expect(agents(root).querySelector(".wt-result")?.textContent).toBe("");
  });

  test("使い方の説明は「表示」で開く。このサーバーの URL で書き、キーは入れない", async () => {
    const root = await start(withKeys().api);
    const text = agents(root).querySelector("pre");
    const toggle = button(agents(root), "表示")[0];
    expect(text?.hidden).toBe(true);
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.getAttribute("aria-controls")).toBe(text?.id);
    expect(labelOf(toggle)).toBe("表示 使い方の説明");
    toggle?.click();
    await settle();
    expect(text?.hidden).toBe(false);
    expect(toggle?.textContent).toBe("非表示");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    const urls = [...(text?.textContent ?? "").matchAll(/https?:\/\/[^/"\s]+/g)].map(([url]) => url);
    expect(new Set(urls.map((url) => new URL(url).origin))).toEqual(new Set([location.origin]));
    expect(text?.textContent).not.toContain("wta_");
    expect(text?.textContent).toContain("$WILD_THREAD_KEY");
  });

  test("使い方の説明をコピーする。できなければ、選んで写せるように文章を開く", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const writeText = vi.fn(async (_text: string) => {});
    stubClipboard(writeText);
    const root = await start(withKeys().api);
    const copy = button(agents(root), "コピー")[0];
    expect(labelOf(copy)).toBe("コピー 使い方の説明");
    copy?.click();
    await settle();
    const text = agents(root).querySelector("pre");
    expect(writeText).toHaveBeenCalledWith(text?.textContent);
    expect(agents(root).textContent).toContain("コピーしました");
    expect(text?.hidden).toBe(true);
    writeText.mockImplementationOnce(async () => {
      throw new DOMException("refused", "NotAllowedError");
    });
    copy?.click();
    await settle();
    expect(agents(root).textContent).toContain("コピーできませんでした");
    expect(text?.hidden).toBe(false);
  });

  test("ローカルには出さない", async () => {
    const root = await start(fakeApi("local").api);
    expect(section(root, "AI エージェント")).toBeUndefined();
  });
});
