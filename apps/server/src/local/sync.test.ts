// The local mode's sync through the repository's files (ADR-025; 02-01, section 10, "ローカルの同期"). Two DATA_DIRs
// stand for two people's PCs; copying files between them stands for git push and pull.
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { type ApiClient, reasonOf, useApiTestResources, webp } from "../api-test-support";
import type { Config } from "../config";
import * as t from "../db/schema";
import { memoryLogger, useTestResources } from "../test-support";
import {
  assertDataDirMatchesMode,
  ensureGitignore,
  type FileWriter,
  fileWriter,
  removeOldDatabase,
  removeTempFiles,
  writeFileAtomic,
} from "./files";
import { LocalSync } from "./sync";

const { start } = useApiTestResources();
const { tempDataDir, migratedDb } = useTestResources();

/** What a browser on this PC sends from the admin. */
const fromAdmin = { Host: "localhost:4310", Origin: "http://localhost:4310" };

const anchor = { version: 1, kind: "element", selector: "#cta", text: "申し込み", prefix: null, suffix: null } as const;

type Pc = ReturnType<typeof start> & { c: ApiClient; local: LocalSync; dir: string };

/** A local server on its own DATA_DIR, set up as `name` unless `setUp` is false. */
async function pc(
  name: string,
  options: { projectName?: string; setUp?: boolean; now?: () => Date; files?: FileWriter; dataDir?: string } = {},
): Promise<Pc> {
  const config: Partial<Config> = options.dataDir ? { dataDir: options.dataDir } : {};
  const api = start({ mode: "local", now: options.now, files: options.files, config });
  if (!api.local) throw new Error("a local server without LocalSync");
  const c = api.client(null, fromAdmin);
  if (options.setUp !== false) await c.auth.setupLocal({ projectName: options.projectName, name });
  return { ...api, c, local: api.local, dir: api.config.dataDir };
}

const create = (p: Pc, body: string, pagePath = "/pricing") =>
  p.c.thread.create({ pagePath, pageOrigin: "http://localhost:5173", anchor, pageVersion: null, body });

/** The files git carries: everything in DATA_DIR but the working SQLite and temporary files. */
function repoFiles(dir: string, sub = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(join(dir, sub))) {
    const rel = sub ? `${sub}/${name}` : name;
    if (rel === ".local" || /^\..+\.tmp$/.test(name)) continue;
    const stat = lstatSync(join(dir, rel));
    if (stat.isDirectory()) for (const [k, v] of repoFiles(dir, rel)) files.set(k, v);
    else if (stat.isFile()) files.set(rel, readFileSync(join(dir, rel)).toString("base64"));
  }
  return files;
}

/** `to` takes `from`'s files as a pull would: new and changed files arrive, removed ones go. */
function pull(from: string, to: string): void {
  const source = repoFiles(from);
  for (const rel of repoFiles(to).keys()) {
    if (source.has(rel)) continue;
    rmSync(join(to, rel));
    // git leaves no empty folders behind.
    for (let dir = dirname(join(to, rel)); dir !== to && readdirSync(dir).length === 0; dir = dirname(dir)) {
      rmSync(dir, { recursive: true });
    }
  }
  const target = repoFiles(to);
  for (const [rel, data] of source) {
    if (target.get(rel) === data) continue;
    mkdirSync(dirname(join(to, rel)), { recursive: true });
    writeFileSync(join(to, rel), Buffer.from(data, "base64"));
  }
}

/** Both sides end with the files of both, as merging two branches that only added files does. */
function merge(a: string, b: string): void {
  const [fromA, fromB] = [repoFiles(a), repoFiles(b)];
  for (const [rel, data] of fromA) {
    if (fromB.has(rel)) continue;
    mkdirSync(dirname(join(b, rel)), { recursive: true });
    writeFileSync(join(b, rel), Buffer.from(data, "base64"));
  }
  for (const [rel, data] of fromB) {
    if (fromA.has(rel)) continue;
    mkdirSync(dirname(join(a, rel)), { recursive: true });
    writeFileSync(join(a, rel), Buffer.from(data, "base64"));
  }
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function put(dir: string, rel: string, content: string | Uint8Array): void {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), content);
}

const commentFile = (id: string, extra: Record<string, unknown> = {}) => ({
  format: "wild-thread/v1",
  id,
  authorName: "AI エージェント",
  body: "直しました",
  createdAt: "2026-12-10T10:00:00+09:00",
  ...extra,
});

const threadFile = (id: string, firstCommentId: string, extra: Record<string, unknown> = {}) => ({
  format: "wild-thread/v1",
  id,
  pagePath: "/",
  anchor,
  pageVersion: null,
  firstCommentId,
  createdAt: "2026-12-10T09:00:00+09:00",
  ...extra,
});

/** A thread written as another PC (or a person) would write it. */
function putThread(dir: string, id: string, firstCommentId: string, body = "ほかの PC から"): void {
  put(dir, `threads/${id}/comments/${firstCommentId}.json`, json(commentFile(firstCommentId, { body })));
  put(dir, `threads/${id}/thread.json`, json(threadFile(id, firstCommentId)));
}

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const skipped = (p: Pc) => p.lines.filter((line) => line.event === "local.file_skipped");

const threadIds = (p: Pc) =>
  p.db
    .select({ id: t.thread.id })
    .from(t.thread)
    .all()
    .map((row) => row.id)
    .sort();

describe("2人の PC で伝わる（ファイルを写して）", () => {
  test("はじめる、コメント、返信、スクリーンショット、解決、未解決に戻す、プロジェクト名の変更、削除が伝わる", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "文言を変えたい");
    await a.c.thread.uploadScreenshot({ threadId: thread.id, image: webp() });
    await a.c.thread.reply({ threadId: thread.id, body: "加藤の返信" });

    const b = await pc("佐藤", { setUp: false });
    pull(a.dir, b.dir);
    expect(await b.c.site.check()).toMatchObject({ needsSetup: true, projectName: "サイト" });
    await b.c.auth.setupLocal({ name: "佐藤" });
    let got = (await b.c.thread.get({ id: thread.id })).thread;
    expect(got.comments.map((c) => [c.authorName, c.body, c.authorId])).toEqual([
      ["加藤", "文言を変えたい", null],
      ["加藤", "加藤の返信", null],
    ]);
    expect(got.hasScreenshot).toBe(true);
    const shot = await b.request(`/screenshots/${thread.id}.webp`, { headers: { Host: "localhost:4310" } });
    expect(shot.status).toBe(200);
    // The site URLs are each PC's own (ADR-025).
    expect((await a.c.site.check()).siteUrls).toEqual(["http://localhost:5173"]);
    expect((await b.c.site.check()).siteUrls).toEqual([]);

    await b.c.thread.reportAnchors({ results: [{ threadId: thread.id, status: "lost" }] });
    await b.c.thread.reply({ threadId: thread.id, body: "佐藤の返信" });
    await b.c.thread.resolve({ threadId: thread.id });
    pull(b.dir, a.dir);
    await a.local.scan();
    got = (await a.c.thread.get({ id: thread.id })).thread;
    expect(got.status).toBe("resolved");
    expect(got.resolvedBy).toEqual({ id: null, name: "佐藤" });
    expect(got.comments.map((c) => c.body)).toEqual(["文言を変えたい", "加藤の返信", "佐藤の返信"]);

    await a.c.thread.reopen({ threadId: thread.id });
    await a.c.project.rename({ name: "サイト改修" });
    pull(a.dir, b.dir);
    await b.local.scan();
    got = (await b.c.thread.get({ id: thread.id })).thread;
    expect(got.status).toBe("open");
    expect(got.resolvedBy).toBeNull();
    // Where B found the anchor is B's own record and stays through imports.
    expect(got.anchorStatus).toBe("lost");
    expect(b.db.select({ lostAt: t.thread.lostAt }).from(t.thread).get()?.lostAt).toBeInstanceOf(Date);
    expect((await b.c.site.check()).projectName).toBe("サイト改修");
    expect((await b.c.project.get()).name).toBe("サイト改修");

    await a.c.thread.delete({ threadId: thread.id });
    expect(existsSync(join(a.dir, "threads", thread.id))).toBe(false);
    expect(existsSync(join(a.dir, "screenshots", `${thread.id}.webp`))).toBe(false);
    pull(a.dir, b.dir);
    await b.local.scan();
    expect(await reasonOf(b.c.thread.get({ id: thread.id }))).toBe("THREAD_DELETED");
    expect([...repoFiles(b.dir).keys()].sort()).toEqual([...repoFiles(a.dir).keys()].sort());
  });

  test("project.json と .gitignore は、同じ内容なら PC が違っても同じバイト列になる", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const b = await pc("佐藤", { projectName: "サイト" });
    const bytes = (p: Pc, rel: string) => readFileSync(join(p.dir, rel), "utf8");
    expect(bytes(a, "project.json")).toBe(bytes(b, "project.json"));
    expect(bytes(a, "project.json")).toBe('{\n  "format": "wild-thread/v1",\n  "name": "サイト"\n}\n');
    await a.c.project.rename({ name: "サイト改修" });
    await b.c.project.rename({ name: "サイト改修" });
    expect(bytes(a, "project.json")).toBe(bytes(b, "project.json"));
    await ensureGitignore(a.dir);
    await ensureGitignore(b.dir);
    expect(bytes(a, ".gitignore")).toBe(bytes(b, ".gitignore"));
  });
});

describe("食い違った状態と時計", () => {
  test("解決と未解決に戻すが別々の PC で起きたら at の遅いほう。同じ時刻なら id の大きいほう。時差の書き方によらない", async () => {
    let clock = Date.parse("2026-12-10T10:00:00Z");
    const now = () => new Date(clock);
    const a = await pc("加藤", { projectName: "サイト", now });
    const { thread } = await create(a, "状態");
    const b = await pc("佐藤", { setUp: false, now });
    pull(a.dir, b.dir);
    await b.c.auth.setupLocal({ name: "佐藤" });
    const statusOn = async (p: Pc) => (await p.c.thread.get({ id: thread.id })).thread.status;

    clock += 60_000;
    await a.c.thread.resolve({ threadId: thread.id });
    clock += 60_000;
    await b.c.thread.resolve({ threadId: thread.id });
    clock += 60_000;
    await a.c.thread.reopen({ threadId: thread.id });
    merge(a.dir, b.dir);
    await a.local.scan();
    await b.local.scan();
    expect([await statusOn(a), await statusOn(b)]).toEqual(["open", "open"]);

    clock += 60_000;
    await b.c.thread.resolve({ threadId: thread.id });
    merge(a.dir, b.dir);
    await a.local.scan();
    const resolved = (await a.c.thread.get({ id: thread.id })).thread;
    expect([resolved.status, resolved.resolvedBy?.name, resolved.resolvedAt]).toEqual([
      "resolved",
      "佐藤",
      new Date(clock).toISOString(),
    ]);

    // The same instant, written with two offsets: the larger id decides.
    const event = (n: number, type: string, at: string) =>
      put(
        a.dir,
        `threads/${thread.id}/events/${uuid(n)}.json`,
        json({ format: "wild-thread/v1", id: uuid(n), type, byName: "田中", at }),
      );
    event(0xfff1, "resolved", "2026-12-11T09:00:00+09:00");
    event(0xfff2, "reopened", "2026-12-11T00:00:00.000Z");
    await a.local.scan();
    expect(await statusOn(a)).toBe("open");
    event(0xfff3, "resolved", "2026-12-11T00:00:00Z");
    await a.local.scan();
    expect(await statusOn(a)).toBe("resolved");
  });

  test("時計の遅れた PC の操作も効く。返信は最後のコメントの後、記録は最後の記録の後になる", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "最初");
    await a.c.thread.resolve({ threadId: thread.id });
    const b = await pc("佐藤", { setUp: false, now: () => new Date(Date.now() - 3_600_000) });
    pull(a.dir, b.dir);
    await b.c.auth.setupLocal({ name: "佐藤" });

    const reply = await b.c.thread.reply({ threadId: thread.id, body: "遅れた時計から" });
    expect(Date.parse(reply.comment.createdAt)).toBeGreaterThan(Date.parse(thread.comments[0]?.createdAt ?? ""));
    const reopened = await b.c.thread.reopen({ threadId: thread.id });
    expect(reopened.thread.status).toBe("open");
    pull(b.dir, a.dir);
    await a.local.scan();
    const got = (await a.c.thread.get({ id: thread.id })).thread;
    expect(got.status).toBe("open");
    expect(got.comments.map((c) => c.body)).toEqual(["最初", "遅れた時計から"]);
  });
});

/** Wraps the real writer: records each change and throws for the paths `fail` picks. */
function recorder(dataDir: string) {
  const inner = fileWriter(dataDir);
  const ops: string[] = [];
  const state: { fail: (rel: string) => boolean } = { fail: () => false };
  const writer: FileWriter = {
    async write(rel, data) {
      if (state.fail(rel)) throw new Error(`cannot write ${rel}`);
      ops.push(`write ${rel}`);
      await inner.write(rel, data);
    },
    async remove(rel) {
      if (state.fail(rel)) throw new Error(`cannot remove ${rel}`);
      ops.push(`remove ${rel}`);
      await inner.remove(rel);
    },
  };
  return { ops, state, writer };
}

describe("書き出し", () => {
  test("スレッドは最初のコメント、thread.json の順に書き、削除は thread.json を先に消す", async () => {
    const dir = tempDataDir();
    const rec = recorder(dir);
    const a = await pc("加藤", { projectName: "サイト", files: rec.writer, dataDir: dir });
    expect(rec.ops).toEqual(["write project.json"]);

    rec.ops.length = 0;
    const { thread } = await create(a, "順番");
    const first = thread.comments[0]?.id;
    expect(rec.ops).toEqual([
      `write threads/${thread.id}/comments/${first}.json`,
      `write threads/${thread.id}/thread.json`,
    ]);

    rec.ops.length = 0;
    await a.c.thread.uploadScreenshot({ threadId: thread.id, image: webp() });
    await a.c.thread.resolve({ threadId: thread.id });
    await a.c.thread.delete({ threadId: thread.id });
    expect(rec.ops.slice(0, 1)).toEqual([`write screenshots/${thread.id}.webp`]);
    expect(rec.ops[1]).toMatch(new RegExp(`^write threads/${thread.id}/events/[0-9a-f-]{36}\\.json$`));
    expect(rec.ops.slice(2)).toEqual([
      `remove threads/${thread.id}/thread.json`,
      `remove threads/${thread.id}`,
      `remove screenshots/${thread.id}.webp`,
    ]);
    expect(threadIds(a)).toEqual([]);

    rec.ops.length = 0;
    const file = {
      format: "wild-thread/v1",
      threads: [
        { id: uuid(1), pagePath: "/", anchor, status: "resolved", comments: [{ id: uuid(2), body: "入れる" }] },
      ],
    };
    await a.c.transfer.importJson({ file: new File([JSON.stringify(file)], "import.json") });
    expect(rec.ops.map((op) => op.replace(/[0-9a-f-]{36}\.json$/, "<id>.json"))).toEqual([
      `write threads/${uuid(1)}/comments/<id>.json`,
      `write threads/${uuid(1)}/events/<id>.json`,
      `write threads/${uuid(1)}/thread.json`,
    ]);
  });

  test("ファイルは同じフォルダの .<ファイル名>.tmp に書いてから名前を変える", async () => {
    const dir = tempDataDir();
    mkdirSync(join(dir, "project.json"));
    await expect(writeFileAtomic(join(dir, "project.json"), "x")).rejects.toThrow();
    expect(readFileSync(join(dir, ".project.json.tmp"), "utf8")).toBe("x");
  });

  test("ファイルに書けなければ SQLite を変えずに UNEXPECTED を返し、その操作で書いたファイルを戻す", async () => {
    const dir = tempDataDir();
    const rec = recorder(dir);
    const a = await pc("加藤", { projectName: "サイト", files: rec.writer, dataDir: dir });
    const { thread } = await create(a, "最初");
    const before = () => repoFiles(dir);
    const snapshot = before();
    const unchanged = async () => {
      expect([...repoFiles(dir).keys()].filter((rel) => !rel.includes("/events/"))).toEqual(
        [...snapshot.keys()].filter((rel) => !rel.includes("/events/")),
      );
      const got = (await a.c.thread.get({ id: thread.id })).thread;
      expect([got.status, got.comments.length, got.hasScreenshot]).toEqual(["open", 1, false]);
      expect((await a.c.thread.list({ status: "all" })).threads).toHaveLength(1);
      expect((await a.c.project.get()).name).toBe("サイト");
    };

    rec.state.fail = (rel) => rel.endsWith("/thread.json");
    expect(await reasonOf(create(a, "書けない"))).toBe("UNEXPECTED");
    expect(readdirSync(join(dir, "threads"))).toEqual([thread.id]);
    await unchanged();

    rec.state.fail = (rel) => rel.includes("/comments/");
    expect(await reasonOf(a.c.thread.reply({ threadId: thread.id, body: "書けない" }))).toBe("UNEXPECTED");
    rec.state.fail = (rel) => rel.includes("/events/");
    expect(await reasonOf(a.c.thread.resolve({ threadId: thread.id }))).toBe("UNEXPECTED");
    rec.state.fail = () => false;
    await a.c.thread.resolve({ threadId: thread.id });
    rec.state.fail = (rel) => rel.includes("/events/");
    expect(await reasonOf(a.c.thread.reopen({ threadId: thread.id }))).toBe("UNEXPECTED");
    expect((await a.c.thread.get({ id: thread.id })).thread.status).toBe("resolved");
    rec.state.fail = () => false;
    await a.c.thread.reopen({ threadId: thread.id });
    rec.state.fail = (rel) => rel.startsWith("screenshots/");
    expect(await reasonOf(a.c.thread.uploadScreenshot({ threadId: thread.id, image: webp() }))).toBe("UNEXPECTED");
    rec.state.fail = (rel) => rel === "project.json";
    expect(await reasonOf(a.c.project.rename({ name: "変えられない" }))).toBe("UNEXPECTED");
    rec.state.fail = (rel) => rel.endsWith("/thread.json");
    expect(await reasonOf(a.c.thread.delete({ threadId: thread.id }))).toBe("UNEXPECTED");
    await unchanged();

    // An import that fails half way leaves none of its files.
    let writes = 0;
    rec.state.fail = () => {
      writes += 1;
      return writes === 3;
    };
    const file = {
      format: "wild-thread/v1",
      threads: [
        { id: uuid(1), pagePath: "/", anchor, status: "open", comments: [{ body: "一つ目" }, { body: "二つ目" }] },
        { id: thread.id, pagePath: "/pricing", anchor, status: "resolved", comments: [{ body: "足す" }] },
      ],
    };
    const upload = new File([JSON.stringify(file)], "import.json", { type: "application/json" });
    expect(await reasonOf(a.c.transfer.importJson({ file: upload }))).toBe("UNEXPECTED");
    expect(existsSync(join(dir, "threads", uuid(1)))).toBe(false);
    await unchanged();
  });

  test("リンクを通しては書かない。道にリンクかファイルがあれば UNEXPECTED、一時ファイルの名前のリンクは置き換える", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "リンク");
    const outside = tempDataDir();
    symlinkSync(outside, join(a.dir, "threads", thread.id, "events"));
    await a.local.scan();
    expect(await reasonOf(a.c.thread.resolve({ threadId: thread.id }))).toBe("UNEXPECTED");
    rmSync(join(a.dir, "threads", thread.id, "events"));
    writeFileSync(join(a.dir, "threads", thread.id, "events"), "");
    expect(await reasonOf(a.c.thread.resolve({ threadId: thread.id }))).toBe("UNEXPECTED");
    expect((await a.c.thread.get({ id: thread.id })).thread.status).toBe("open");
    expect(readdirSync(outside)).toEqual([]);

    const linked = uuid(7);
    putThread(outside, linked, uuid(8));
    symlinkSync(join(outside, "threads", linked), join(a.dir, "threads", linked));
    const file = {
      format: "wild-thread/v1",
      threads: [{ id: linked, pagePath: "/", anchor, status: "resolved", comments: [{ body: "リンクの先へ" }] }],
    };
    const upload = new File([JSON.stringify(file)], "import.json", { type: "application/json" });
    expect(await reasonOf(a.c.transfer.importJson({ file: upload }))).toBe("UNEXPECTED");
    expect([...repoFiles(outside).keys()].sort()).toEqual(
      [`threads/${linked}/comments/${uuid(8)}.json`, `threads/${linked}/thread.json`].sort(),
    );

    put(outside, "target.txt", "そのまま");
    symlinkSync(join(outside, "target.txt"), join(a.dir, ".project.json.tmp"));
    await a.c.project.rename({ name: "サイト改修" });
    expect(readFileSync(join(outside, "target.txt"), "utf8")).toBe("そのまま");
    expect(JSON.parse(readFileSync(join(a.dir, "project.json"), "utf8")).name).toBe("サイト改修");

    // What could not be put back after a failure is not written over: a link in place of the file, or a file the
    // server cannot read.
    const saved = readFileSync(join(a.dir, "project.json"));
    rmSync(join(a.dir, "project.json"));
    symlinkSync(join(outside, "target.txt"), join(a.dir, "project.json"));
    expect(await reasonOf(a.c.project.rename({ name: "リンクの上に" }))).toBe("UNEXPECTED");
    expect(lstatSync(join(a.dir, "project.json")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(outside, "target.txt"), "utf8")).toBe("そのまま");
    rmSync(join(a.dir, "project.json"));
    writeFileSync(join(a.dir, "project.json"), saved);
    if (process.getuid?.() !== 0) {
      chmodSync(join(a.dir, "project.json"), 0o000);
      try {
        expect(await reasonOf(a.c.project.rename({ name: "読めない上に" }))).toBe("UNEXPECTED");
      } finally {
        chmodSync(join(a.dir, "project.json"), 0o644);
      }
      expect(readFileSync(join(a.dir, "project.json"))).toEqual(saved);
    }
    expect((await a.c.project.get()).name).toBe("サイト改修");
  });

  test("後始末にも失敗したら ERROR を出して元のエラーを返す。削除は thread.json が消えたら SQLite も消す", async () => {
    const dir = tempDataDir();
    const rec = recorder(dir);
    const a = await pc("加藤", { projectName: "サイト", files: rec.writer, dataDir: dir });
    // thread.json cannot be written, and then the comment file written before it cannot be removed.
    let failedThreadJson = false;
    rec.state.fail = (rel) => {
      if (rel.endsWith("/thread.json")) failedThreadJson = true;
      return rel.endsWith("/thread.json") || (failedThreadJson && rel.includes("/comments/"));
    };
    expect(await reasonOf(create(a, "戻せない"))).toBe("UNEXPECTED");
    expect(a.lines.filter((line) => line.event === "local.rollback_failed")).toEqual([
      expect.objectContaining({ level: "error", paths: [expect.stringMatching(/\/comments\//)] }),
    ]);
    expect(threadIds(a)).toEqual([]);

    rec.state.fail = () => false;
    const { thread } = await create(a, "消す");
    rec.state.fail = (rel) => rel === `threads/${thread.id}`;
    expect(await reasonOf(a.c.thread.delete({ threadId: thread.id }))).toBe("UNEXPECTED");
    expect(await reasonOf(a.c.thread.get({ id: thread.id }))).toBe("THREAD_DELETED");
    expect(existsSync(join(dir, "threads", thread.id, "thread.json"))).toBe(false);
    rec.state.fail = () => false;
    await a.c.thread.delete({ threadId: thread.id });
    expect(existsSync(join(dir, "threads", thread.id))).toBe(false);
  });

  test("SQLite に入れられなければ、書いたファイルを戻して UNEXPECTED を返す。送り直しても二重にならない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "最初");
    const before = repoFiles(a.dir);
    a.db.$client.exec("CREATE TRIGGER refuse BEFORE INSERT ON comment BEGIN SELECT RAISE(ABORT, 'busy'); END");
    expect(await reasonOf(a.c.thread.reply({ threadId: thread.id, body: "入らない" }))).toBe("UNEXPECTED");
    expect(await reasonOf(create(a, "入らない"))).toBe("UNEXPECTED");
    expect(repoFiles(a.dir)).toEqual(before);
    a.db.$client.exec("DROP TRIGGER refuse");
    await a.c.thread.reply({ threadId: thread.id, body: "入る" });
    await a.local.scan();
    expect((await a.c.thread.get({ id: thread.id })).thread.comments.map((c) => c.body)).toEqual(["最初", "入る"]);
  });

  test("書き換えるファイルも、SQLite を変えられなければ前の中身に戻す（名前の変更、スクリーンショット、はじめる）", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "最初");
    const before = repoFiles(a.dir);
    a.db.$client.exec("CREATE TRIGGER refuse_project BEFORE UPDATE ON project BEGIN SELECT RAISE(ABORT, 'busy'); END");
    expect(await reasonOf(a.c.project.rename({ name: "変わらない" }))).toBe("UNEXPECTED");
    a.db.$client.exec("CREATE TRIGGER refuse_thread BEFORE UPDATE ON thread BEGIN SELECT RAISE(ABORT, 'busy'); END");
    expect(await reasonOf(a.c.thread.uploadScreenshot({ threadId: thread.id, image: webp() }))).toBe("UNEXPECTED");
    expect(repoFiles(a.dir)).toEqual(before);
    a.db.$client.exec("DROP TRIGGER refuse_project; DROP TRIGGER refuse_thread");
    await a.local.scan();
    expect((await a.c.project.get()).name).toBe("サイト");
    expect((await a.c.thread.get({ id: thread.id })).thread.hasScreenshot).toBe(false);
    // Putting the old bytes back is this PC's write: the scan does not count it as brought in.
    expect(a.lines.filter((line) => line.event === "local.imported")).toEqual([]);

    // A project.json that a pull changed since the last scan is brought in before it is written over, so that putting
    // it back leaves SQLite holding it.
    put(a.dir, "project.json", json({ format: "wild-thread/v1", name: "引いてきた" }));
    a.db.$client.exec(
      "CREATE TRIGGER refuse_name BEFORE UPDATE ON project WHEN NEW.name = '変わらない' BEGIN SELECT RAISE(ABORT, 'busy'); END",
    );
    expect(await reasonOf(a.c.project.rename({ name: "変わらない" }))).toBe("UNEXPECTED");
    expect(JSON.parse(readFileSync(join(a.dir, "project.json"), "utf8")).name).toBe("引いてきた");
    expect((await a.c.project.get()).name).toBe("引いてきた");
    await a.local.scan();
    expect((await a.c.project.get()).name).toBe("引いてきた");
    expect(a.lines.filter((line) => line.event === "local.imported")).toEqual([
      expect.objectContaining({ files: 1, removed: 0 }),
    ]);

    const b = await pc("佐藤", { setUp: false });
    putThread(b.dir, uuid(1), uuid(2));
    b.db.$client.exec(`CREATE TRIGGER refuse_owner BEFORE INSERT ON "user" BEGIN SELECT RAISE(ABORT, 'busy'); END`);
    expect(await reasonOf(b.c.auth.setupLocal({ projectName: "はじめられない", name: "佐藤" }))).toBe("UNEXPECTED");
    expect(existsSync(join(b.dir, "project.json"))).toBe(false);
    expect(b.db.select().from(t.project).all()).toEqual([]);
    expect(threadIds(b)).toEqual([]);
    expect(await b.c.site.check()).toMatchObject({ needsSetup: true, projectName: null });
    b.db.$client.exec("DROP TRIGGER refuse_owner");
    await b.c.auth.setupLocal({ projectName: "サイト", name: "佐藤" });
    expect(JSON.parse(readFileSync(join(b.dir, "project.json"), "utf8")).name).toBe("サイト");
  });

  test("インポートは、SQLite に入れられなければ、どのスレッドも変えずにファイルを戻す", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "最初");
    const before = repoFiles(a.dir);
    a.db.$client.exec(
      "CREATE TRIGGER refuse BEFORE INSERT ON comment WHEN NEW.body = '入らない' BEGIN SELECT RAISE(ABORT, 'busy'); END",
    );
    const file = {
      format: "wild-thread/v1",
      threads: [
        { id: thread.id, pagePath: "/pricing", anchor, status: "resolved", comments: [{ body: "足す" }] },
        { id: uuid(1), pagePath: "/", anchor, status: "open", comments: [{ body: "入らない" }] },
      ],
    };
    const upload = new File([JSON.stringify(file)], "import.json", { type: "application/json" });
    expect(await reasonOf(a.c.transfer.importJson({ file: upload }))).toBe("UNEXPECTED");
    expect(repoFiles(a.dir)).toEqual(before);
    const got = (await a.c.thread.get({ id: thread.id })).thread;
    expect([got.status, got.comments.length]).toEqual(["open", 1]);
    expect(threadIds(a)).toEqual([thread.id]);
    a.db.$client.exec("DROP TRIGGER refuse");
    await a.local.scan();
    expect(a.lines.filter((line) => line.event === "local.imported")).toEqual([]);
  });

  test("削除で残りを消せなくても、スクリーンショットは消しにいく。残ったスクリーンショットは WARN に出る", async () => {
    const dir = tempDataDir();
    const rec = recorder(dir);
    const a = await pc("加藤", { projectName: "サイト", files: rec.writer, dataDir: dir });
    const first = (await create(a, "フォルダが残る")).thread;
    await a.c.thread.uploadScreenshot({ threadId: first.id, image: webp() });
    rec.state.fail = (rel) => rel === `threads/${first.id}`;
    expect(await reasonOf(a.c.thread.delete({ threadId: first.id }))).toBe("UNEXPECTED");
    expect(existsSync(join(dir, "screenshots", `${first.id}.webp`))).toBe(false);
    expect(threadIds(a)).toEqual([]);

    rec.state.fail = () => false;
    const second = (await create(a, "画像が残る")).thread;
    await a.c.thread.uploadScreenshot({ threadId: second.id, image: webp() });
    rec.state.fail = (rel) => rel.startsWith("screenshots/");
    expect(await reasonOf(a.c.thread.delete({ threadId: second.id }))).toBe("UNEXPECTED");
    await a.local.scan();
    expect(skipped(a)).toContainEqual(
      expect.objectContaining({ path: `screenshots/${second.id}.webp`, reason: expect.stringContaining("no thread") }),
    );
    expect(skipped(a)).toContainEqual(
      expect.objectContaining({ path: `threads/${first.id}`, reason: "a thread folder without thread.json" }),
    );
    rec.state.fail = () => false;
    await a.c.thread.delete({ threadId: first.id });
    await a.c.thread.delete({ threadId: second.id });
    expect(repoFiles(dir).has(`screenshots/${second.id}.webp`)).toBe(false);
    expect(existsSync(join(dir, "threads", first.id))).toBe(false);
  });

  test("読み戻せないファイルは書かない（9999年を超える時刻）。一時ファイルの名前のフォルダは片付けて書く", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "最初");
    const id = uuid(1);
    put(
      a.dir,
      `threads/${thread.id}/comments/${id}.json`,
      json(commentFile(id, { createdAt: "9999-12-31T23:59:59.999Z" })),
    );
    await a.local.scan();
    const before = repoFiles(a.dir);
    expect(await reasonOf(a.c.thread.reply({ threadId: thread.id, body: "あふれる" }))).toBe("UNEXPECTED");
    expect(repoFiles(a.dir)).toEqual(before);

    mkdirSync(join(a.dir, ".project.json.tmp", "inside"), { recursive: true });
    await a.c.project.rename({ name: "サイト改修" });
    expect(existsSync(join(a.dir, ".project.json.tmp"))).toBe(false);
    expect(JSON.parse(readFileSync(join(a.dir, "project.json"), "utf8")).name).toBe("サイト改修");
  });

  test(".gitignore はないときだけ作り、あるときは足りない行だけを足して、使う人の行を残す", async () => {
    const dir = tempDataDir();
    await ensureGitignore(dir);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(".local/\n*.tmp\n");
    const before = statSync(join(dir, ".gitignore")).mtimeMs;
    await ensureGitignore(dir);
    expect(statSync(join(dir, ".gitignore")).mtimeMs).toBe(before);

    writeFileSync(join(dir, ".gitignore"), "screenshots/\n*.tmp");
    await ensureGitignore(dir);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("screenshots/\n*.tmp\n.local/\n");

    // A link would copy what it points to into the repository: the server refuses to start instead.
    const linked = tempDataDir();
    put(linked, "elsewhere", "外の中身\n");
    symlinkSync(join(linked, "elsewhere"), join(linked, ".gitignore"));
    await expect(ensureGitignore(linked)).rejects.toThrow("symbolic link or not a file");
    expect(readFileSync(join(linked, "elsewhere"), "utf8")).toBe("外の中身\n");
  });

  test(".local/ は、.wild-thread/.gitignore のないブランチでも git の対象にならないように、自分の .gitignore を持つ", async () => {
    const dir = tempDataDir();
    const inner = join(dir, ".local", ".gitignore");
    await ensureGitignore(dir);
    expect(readFileSync(inner, "utf8")).toBe("*\n");
    // Not written again: a server that was set up before still has to start on a full disk.
    const { ino } = statSync(inner);
    await ensureGitignore(dir);
    expect(statSync(inner).ino).toBe(ino);

    writeFileSync(inner, "");
    await ensureGitignore(dir);
    expect(readFileSync(inner, "utf8")).toBe("*\n");

    // A server up to 0.2.0 left a .local/ without one, next to a .gitignore that is complete.
    rmSync(inner);
    await ensureGitignore(dir);
    expect(readFileSync(inner, "utf8")).toBe("*\n");

    // A link is replaced, never written through.
    rmSync(inner);
    put(dir, "elsewhere", "外の中身\n");
    symlinkSync(join(dir, "elsewhere"), inner);
    await ensureGitignore(dir);
    expect(readFileSync(join(dir, "elsewhere"), "utf8")).toBe("外の中身\n");
    expect(readFileSync(inner, "utf8")).toBe("*\n");
  });
});

describe("取り込み", () => {
  test("AI エージェントが足したコメントのファイルを取り込む。ファイルから作る行は名前だけを持つ", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "直してください");
    const id = crypto.randomUUID();
    put(
      a.dir,
      `threads/${thread.id}/comments/${id}.json`,
      json(commentFile(id, { createdAt: new Date().toISOString() })),
    );
    await a.local.scan();
    const got = (await a.c.thread.get({ id: thread.id })).thread;
    expect(got.comments.map((c) => [c.authorName, c.body, c.authorId])).toEqual([
      ["加藤", "直してください", null],
      ["AI エージェント", "直しました", null],
    ]);
    expect(a.db.select({ userId: t.comment.userId }).from(t.comment).all()).toEqual([
      { userId: null },
      { userId: null },
    ]);
  });

  test("止まっているあいだに消えたスレッドは、フォルダに読まないファイルだけが残っていても SQLite から外す", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "消える");
    rmSync(join(a.dir, "threads", thread.id), { recursive: true });
    put(a.dir, `threads/${thread.id}/.DS_Store`, "x");
    mkdirSync(join(a.dir, "threads", thread.id, "comments"));
    // A new LocalSync stands for the server started again: it has seen no file yet.
    await new LocalSync({ db: a.db, log: memoryLogger("error").log, dataDir: a.dir }).scan();
    expect(threadIds(a)).toEqual([]);
  });

  test("読めないスレッドのフォルダは飛ばして WARN を出し、ほかのスレッドは取り込む", async () => {
    if (process.getuid?.() === 0) throw new Error("this test needs a user that file permissions apply to, not root");
    const a = await pc("加藤", { projectName: "サイト" });
    putThread(a.dir, uuid(1), uuid(2));
    putThread(a.dir, uuid(3), uuid(4));
    const locked = join(a.dir, "threads", uuid(1), "comments");
    chmodSync(locked, 0o000);
    try {
      await a.local.scan();
      expect(threadIds(a)).toEqual([uuid(3)]);
      expect(skipped(a)).toContainEqual(
        expect.objectContaining({ path: `threads/${uuid(1)}/comments`, reason: "cannot read (EACCES)" }),
      );
    } finally {
      chmodSync(locked, 0o755);
    }
    await a.local.scan();
    expect(threadIds(a)).toEqual([uuid(1), uuid(3)]);

    // A thread SQLite has stays as it is, with this PC's anchor result, while its folder cannot be read.
    await a.c.thread.reportAnchors({ results: [{ threadId: uuid(1), status: "found" }] });
    const folder = join(a.dir, "threads", uuid(1));
    chmodSync(folder, 0o000);
    try {
      await a.local.scan();
      await a.local.scan();
      expect(threadIds(a)).toEqual([uuid(1), uuid(3)]);
      expect(skipped(a).filter((line) => line.path === `threads/${uuid(1)}`)).toEqual([
        expect.objectContaining({ reason: "cannot read (EACCES)" }),
      ]);
    } finally {
      chmodSync(folder, 0o755);
    }
    expect((await a.c.thread.get({ id: uuid(1) })).thread.anchorStatus).toBe("found");

    // A record that cannot be read does not turn a resolved thread back to open.
    const event = `threads/${uuid(3)}/events/${uuid(5)}.json`;
    put(
      a.dir,
      event,
      json({ format: "wild-thread/v1", id: uuid(5), type: "resolved", byName: "田中", at: "2026-12-11T10:00:00Z" }),
    );
    await a.local.scan();
    chmodSync(join(a.dir, event), 0o000);
    try {
      // A new comment makes the scan read the thread again.
      put(a.dir, `threads/${uuid(3)}/comments/${uuid(6)}.json`, json(commentFile(uuid(6))));
      await a.local.scan();
      expect((await a.c.thread.get({ id: uuid(3) })).thread.status).toBe("resolved");
      expect(skipped(a).at(-1)).toMatchObject({ path: event, reason: "cannot open (EACCES)" });
      // An operation on it fails rather than guess its state.
      expect(await reasonOf(a.c.thread.reopen({ threadId: uuid(3) }))).toBe("UNEXPECTED");
    } finally {
      chmodSync(join(a.dir, event), 0o644);
    }
    await a.c.thread.reopen({ threadId: uuid(3) });
    expect((await a.c.thread.get({ id: uuid(3) })).thread.status).toBe("open");
  });

  test("screenshots/ が読めなくても、コメントは取り込み、スクリーンショットの有無はそのままにする", async () => {
    if (process.getuid?.() === 0) throw new Error("this test needs a user that file permissions apply to, not root");
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "画像つき");
    await a.c.thread.uploadScreenshot({ threadId: thread.id, image: webp() });
    const shots = join(a.dir, "screenshots");
    const has = async () => (await a.c.thread.get({ id: thread.id })).thread.hasScreenshot;
    chmodSync(shots, 0o000);
    try {
      putThread(a.dir, uuid(1), uuid(2));
      await a.local.scan();
      await a.local.scan();
      expect(threadIds(a)).toEqual([uuid(1), thread.id]);
      expect(await has()).toBe(true);
      await a.c.thread.reply({ threadId: thread.id, body: "返信できる" });
      await a.c.thread.reply({ threadId: thread.id, body: "もう一度" });
      await a.local.scan();
      expect(await has()).toBe(true);
      expect(skipped(a).filter((line) => String(line.path).startsWith("screenshots"))).toEqual([
        expect.objectContaining({ path: "screenshots", reason: "cannot read (EACCES)" }),
      ]);
    } finally {
      chmodSync(shots, 0o755);
    }
    await a.local.scan();
    expect(await has()).toBe(true);
  });

  test("読めなかったスクリーンショットは、権限を直せば、更新時刻が同じでも次の回に読む", async () => {
    if (process.getuid?.() === 0) throw new Error("this test needs a user that file permissions apply to, not root");
    const a = await pc("加藤", { projectName: "サイト" });
    putThread(a.dir, uuid(1), uuid(2));
    const shot = `screenshots/${uuid(1)}.webp`;
    put(a.dir, shot, await webp().bytes());
    chmodSync(join(a.dir, shot), 0o000);
    const has = async () => (await a.c.thread.get({ id: uuid(1) })).thread.hasScreenshot;
    try {
      await a.local.scan();
      expect(await has()).toBe(false);
      expect(skipped(a)).toContainEqual(expect.objectContaining({ path: shot, reason: "cannot open (EACCES)" }));
    } finally {
      chmodSync(join(a.dir, shot), 0o644);
    }
    await a.local.scan();
    expect(await has()).toBe(true);
  });

  test("取り込みの数は、この PC の操作が先に読んだほかの人のファイルも数え、失敗した回の分も落とさない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "最初");
    const imported = () => a.lines.filter((line) => line.event === "local.imported");
    // Someone else's reply arrives, and this PC replies before the scan sees it.
    put(a.dir, `threads/${thread.id}/comments/${uuid(1)}.json`, json(commentFile(uuid(1))));
    await a.c.thread.reply({ threadId: thread.id, body: "自分の" });
    await a.local.scan();
    expect(imported()).toEqual([expect.objectContaining({ files: 1, removed: 0 })]);

    // A scan that fails counts nothing; the next one counts what went.
    rmSync(join(a.dir, `threads/${thread.id}/comments/${uuid(1)}.json`));
    a.db.$client.exec("CREATE TRIGGER refuse BEFORE DELETE ON comment BEGIN SELECT RAISE(ABORT, 'busy'); END");
    await expect(a.local.scan()).rejects.toThrow("busy");
    a.db.$client.exec("DROP TRIGGER refuse");
    await a.local.scan();
    expect(imported().at(-1)).toMatchObject({ files: 0, removed: 1 });

    // A delete whose SQLite step fails: the files went by this PC's hand, so the scan that drops the row counts none.
    a.db.$client.exec("CREATE TRIGGER refuse BEFORE DELETE ON thread BEGIN SELECT RAISE(ABORT, 'busy'); END");
    expect(await reasonOf(a.c.thread.delete({ threadId: thread.id }))).toBe("UNEXPECTED");
    a.db.$client.exec("DROP TRIGGER refuse");
    await a.local.scan();
    expect(threadIds(a)).toEqual([]);
    expect(imported()).toHaveLength(2);
  });

  test("消えた数（removed）は、取り込んでいたファイルだけを数える", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const imported = () => a.lines.filter((line) => line.event === "local.imported");
    // A folder without thread.json and a file with a conflict marker: listed, never brought in.
    put(a.dir, `threads/${uuid(1)}/comments/${uuid(2)}.json`, json(commentFile(uuid(2))));
    putThread(a.dir, uuid(3), uuid(4));
    put(a.dir, `threads/${uuid(3)}/comments/${uuid(5)}.json`, "<<<<<<< HEAD\n");
    await a.local.scan();
    expect(imported()).toEqual([expect.objectContaining({ files: 2, removed: 0 })]);
    rmSync(join(a.dir, "threads", uuid(1)), { recursive: true });
    rmSync(join(a.dir, "threads", uuid(3), "comments", `${uuid(5)}.json`));
    await a.local.scan();
    expect(imported()).toHaveLength(1);
    rmSync(join(a.dir, "threads", uuid(3)), { recursive: true });
    await a.local.scan();
    expect(imported().at(-1)).toMatchObject({ files: 0, removed: 2 });
  });

  test("取り込みはファイルを消さない。thread.json が消えているあいだは SQLite から外し、戻れば戻す", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "途中");
    const before = repoFiles(a.dir);
    const threadJson = readFileSync(join(a.dir, "threads", thread.id, "thread.json"));
    rmSync(join(a.dir, "threads", thread.id, "thread.json"));
    await a.local.scan();
    expect(threadIds(a)).toEqual([]);
    expect(existsSync(join(a.dir, "threads", thread.id, "comments", `${thread.comments[0]?.id}.json`))).toBe(true);
    writeFileSync(join(a.dir, "threads", thread.id, "thread.json"), threadJson);
    await a.local.scan();
    expect(threadIds(a)).toEqual([thread.id]);
    expect(repoFiles(a.dir)).toEqual(before);
  });

  test("updated_at は、スレッド、コメント、記録の一番遅い時刻で、取り込みのたびに計算し直す", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const [id, first, later] = [uuid(1), uuid(2), uuid(3)];
    putThread(a.dir, id, first);
    put(
      a.dir,
      `threads/${id}/events/${uuid(4)}.json`,
      json({
        format: "wild-thread/v1",
        id: uuid(4),
        type: "resolved",
        byName: "田中",
        at: "2026-12-10T12:00:00+09:00",
      }),
    );
    await a.local.scan();
    const updatedAt = async () => (await a.c.thread.get({ id })).thread.updatedAt;
    expect(await updatedAt()).toBe("2026-12-10T03:00:00.000Z");
    put(
      a.dir,
      `threads/${id}/comments/${later}.json`,
      json(commentFile(later, { createdAt: "2026-12-10T13:00:00+09:00" })),
    );
    await a.local.scan();
    expect(await updatedAt()).toBe("2026-12-10T04:00:00.000Z");
    rmSync(join(a.dir, `threads/${id}/comments/${later}.json`));
    await a.local.scan();
    expect(await updatedAt()).toBe("2026-12-10T03:00:00.000Z");
  });

  test("形の合わないファイルは取り込まず、同じパスと更新時刻につき1回だけ WARN を出す。直れば取り込む", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const id = uuid(1);
    putThread(a.dir, id, uuid(2));
    await a.local.scan();
    const cases: [string, string, string][] = [
      ["not JSON", "{", "not JSON"],
      [
        "git の衝突の印",
        `<<<<<<< HEAD\n${json(commentFile(uuid(10)))}=======\n${json(commentFile(uuid(10)))}>>>>>>> main\n`,
        "not JSON",
      ],
      ["名前が41文字", json(commentFile(uuid(10), { authorName: "あ".repeat(41) })), "authorName"],
      ["本文が空", json(commentFile(uuid(10), { body: "  " })), "body"],
      ["時差のない日時", json(commentFile(uuid(10), { createdAt: "2026-12-10T10:00:00" })), "createdAt"],
      // Within the regex, but past what the server can store and give back once the offset is applied.
      [
        "UTC で 10000 年になる日時",
        json(commentFile(uuid(10), { createdAt: "9999-12-31T23:30:00-01:00" })),
        "createdAt",
      ],
      [
        "UTC で 0000 年より前の日時",
        json(commentFile(uuid(10), { createdAt: "0000-01-01T00:30:00+01:00" })),
        "createdAt",
      ],
      ["ID と名前が違う", json(commentFile(uuid(11))), "its id is not its name"],
      ["知らない format", json(commentFile(uuid(10), { format: "wild-thread/v2" })), 'unknown format "wild-thread/v2"'],
      ["大きすぎる", json(commentFile(uuid(10), { padding: "x".repeat(64 * 1024) })), "larger than 65536 bytes"],
    ];
    const rel = `threads/${id}/comments/${uuid(10)}.json`;
    for (const [label, content, reason] of cases) {
      put(a.dir, rel, content);
      const warned = skipped(a).length;
      await a.local.scan();
      await a.local.scan();
      expect([label, (await a.c.thread.get({ id })).thread.comments.length]).toEqual([label, 1]);
      expect([label, skipped(a).length - warned]).toEqual([label, 1]);
      expect(skipped(a).at(-1)).toMatchObject({ level: "warn", path: rel });
      expect([label, String(skipped(a).at(-1)?.reason)]).toEqual([label, expect.stringContaining(reason)]);
      rmSync(join(a.dir, rel));
    }

    put(a.dir, rel, json(commentFile(uuid(10), { mood: "知らない項目" })));
    await a.local.scan();
    expect((await a.c.thread.get({ id })).thread.comments).toHaveLength(2);
  });

  test("thread.json のないフォルダと、最初のコメントのないスレッドは取り込まない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const [lonely, headless, first] = [uuid(1), uuid(2), uuid(3)];
    put(a.dir, `threads/${lonely}/comments/${uuid(4)}.json`, json(commentFile(uuid(4))));
    put(a.dir, `threads/${headless}/thread.json`, json(threadFile(headless, first)));
    put(a.dir, `threads/${headless}/comments/${uuid(5)}.json`, json(commentFile(uuid(5))));
    await a.local.scan();
    expect(threadIds(a)).toEqual([]);
    expect(
      skipped(a)
        .map((line) => line.path)
        .sort(),
    ).toEqual([`threads/${lonely}`, `threads/${headless}/thread.json`].sort());
    put(a.dir, `threads/${headless}/comments/${first}.json`, json(commentFile(first)));
    await a.local.scan();
    expect(threadIds(a)).toEqual([headless]);
    expect((await a.c.thread.get({ id: headless })).thread.comments.map((c) => c.id)).toEqual([first, uuid(5)]);
  });

  test("一時ファイルは読まず、シンボリックリンクはたどらず、UUID でない名前は読まない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const id = uuid(1);
    putThread(a.dir, id, uuid(2));
    const outside = tempDataDir();
    put(outside, "comment.json", json(commentFile(uuid(3))));
    putThread(outside, uuid(9), uuid(8));
    put(outside, "shot.webp", await webp().bytes());

    put(a.dir, `threads/${id}/comments/.${uuid(4)}.json.tmp`, json(commentFile(uuid(4))));
    symlinkSync(join(outside, "comment.json"), join(a.dir, `threads/${id}/comments/${uuid(3)}.json`));
    symlinkSync(join(outside, "threads", uuid(9)), join(a.dir, `threads/${uuid(9)}`));
    mkdirSync(join(a.dir, "screenshots"), { recursive: true });
    symlinkSync(join(outside, "shot.webp"), join(a.dir, `screenshots/${id}.webp`));
    put(a.dir, `threads/${id}/comments/notes.json`, json(commentFile(uuid(5))));
    put(a.dir, `threads/${id}/comments/${uuid(0xabc6).toUpperCase()}.json`, json(commentFile(uuid(0xabc6))));
    put(a.dir, "threads/not-a-uuid/thread.json", "{}");
    put(a.dir, `threads/${id}/README.md`, "メモ");
    await a.local.scan();

    const got = (await a.c.thread.get({ id })).thread;
    expect(got.comments.map((c) => c.id)).toEqual([uuid(2)]);
    expect(got.hasScreenshot).toBe(false);
    expect(threadIds(a)).toEqual([id]);
    const shot = await a.request(`/screenshots/${id}.webp`, { headers: { Host: "localhost:4310" } });
    expect(shot.status).toBe(404);
    expect(
      skipped(a)
        .map((line) => `${line.path}: ${line.reason}`)
        .sort(),
    ).toEqual(
      [
        `screenshots/${id}.webp: a symbolic link`,
        `threads/${id}/README.md: not a name of the file format (thread.json, comments/, events/)`,
        `threads/${id}/comments/${uuid(3)}.json: a symbolic link`,
        `threads/${id}/comments/${uuid(0xabc6).toUpperCase()}.json: the name is not <UUID in lower case>.json`,
        `threads/${id}/comments/notes.json: the name is not <UUID in lower case>.json`,
        `threads/${uuid(9)}: a symbolic link`,
        "threads/not-a-uuid: the name is not a UUID in lower case",
      ].sort(),
    );
  });

  test("threads/ と screenshots/ そのものがリンクなら、どちらも読まない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "ここのもの");
    await a.c.thread.uploadScreenshot({ threadId: thread.id, image: webp() });
    const outside = tempDataDir();
    putThread(outside, uuid(1), uuid(2));
    put(outside, `screenshots/${thread.id}.webp`, await webp().bytes());
    rmSync(join(a.dir, "screenshots"), { recursive: true });
    symlinkSync(join(outside, "screenshots"), join(a.dir, "screenshots"));
    const shot = await a.request(`/screenshots/${thread.id}.webp`, { headers: { Host: "localhost:4310" } });
    expect(shot.status).toBe(404);
    await a.local.scan();
    expect((await a.c.thread.get({ id: thread.id })).thread.hasScreenshot).toBe(false);

    rmSync(join(a.dir, "threads"), { recursive: true });
    symlinkSync(join(outside, "threads"), join(a.dir, "threads"));
    await a.local.scan();
    expect(threadIds(a)).toEqual([]);
    expect(skipped(a).map((line) => `${line.path}: ${line.reason}`)).toEqual([
      "screenshots: a symbolic link",
      "threads: a symbolic link",
    ]);
  });

  test("スクリーンショットは 2MB までの WebP だけ。thread.json が大きすぎればスレッドを取り込まない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const [small, large, fake] = [uuid(1), uuid(2), uuid(3)];
    for (const id of [small, large, fake]) putThread(a.dir, id, uuid(Number.parseInt(id.slice(-4), 16) + 100));
    put(a.dir, `screenshots/${small}.webp`, await webp(2 * 1024 * 1024).bytes());
    put(a.dir, `screenshots/${large}.webp`, await webp(2 * 1024 * 1024 + 1).bytes());
    put(a.dir, `screenshots/${fake}.webp`, "<html>");
    const big = uuid(4);
    put(a.dir, `threads/${big}/comments/${uuid(5)}.json`, json(commentFile(uuid(5))));
    put(a.dir, `threads/${big}/thread.json`, json(threadFile(big, uuid(5), { padding: "x".repeat(64 * 1024) })));
    await a.local.scan();
    const has = async (id: string) => (await a.c.thread.get({ id })).thread.hasScreenshot;
    expect([await has(small), await has(large), await has(fake)]).toEqual([true, false, false]);
    expect(threadIds(a)).toEqual([small, large, fake].sort());
    rmSync(join(a.dir, `screenshots/${small}.webp`));
    await a.local.scan();
    expect(await has(small)).toBe(false);
  });

  test("同じコメントの ID が2つのスレッドにあれば、先に読んだほうを使う。そちらから消えれば、もう一方が取り込む", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const [x, y, shared] = [uuid(1), uuid(2), uuid(9)];
    putThread(a.dir, x, uuid(3));
    putThread(a.dir, y, uuid(4));
    put(a.dir, `threads/${x}/comments/${shared}.json`, json(commentFile(shared, { body: "x のもの" })));
    put(a.dir, `threads/${y}/comments/${shared}.json`, json(commentFile(shared, { body: "y のもの" })));
    await a.local.scan();
    const bodies = async (id: string) => (await a.c.thread.get({ id })).thread.comments.map((c) => c.body);
    expect(await bodies(x)).toEqual(["ほかの PC から", "x のもの"]);
    expect(await bodies(y)).toEqual(["ほかの PC から"]);
    expect(skipped(a).at(-1)).toMatchObject({ path: `threads/${y}/comments/${shared}.json` });

    rmSync(join(a.dir, `threads/${x}/comments/${shared}.json`));
    await a.local.scan();
    expect(await bodies(x)).toEqual(["ほかの PC から"]);
    expect(await bodies(y)).toEqual(["ほかの PC から", "y のもの"]);
  });

  test("取り込んだファイルの数を INFO に出す。この PC が書いたファイルは数えない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "自分の");
    const imported = () => a.lines.filter((line) => line.event === "local.imported");
    await a.local.scan();
    expect(imported()).toEqual([]);
    const id = uuid(1);
    put(a.dir, `threads/${thread.id}/comments/${id}.json`, json(commentFile(id)));
    await a.local.scan();
    expect(imported()).toEqual([expect.objectContaining({ level: "info", files: 1, removed: 0 })]);
    rmSync(join(a.dir, `threads/${thread.id}/comments/${id}.json`));
    await a.local.scan();
    expect(imported().at(-1)).toMatchObject({ files: 0, removed: 1 });
  });

  test("はじめる前は取り込まず、はじめるで全件を取り込む。見張りはそのあと3秒ごとに取り込む", async () => {
    const b = await pc("佐藤", { setUp: false });
    put(b.dir, "project.json", json({ format: "wild-thread/v1", name: "サイト" }));
    putThread(b.dir, uuid(1), uuid(2));
    await b.local.start();
    try {
      expect(threadIds(b)).toEqual([]);
      await b.c.auth.setupLocal({ name: "佐藤" });
      expect(threadIds(b)).toEqual([uuid(1)]);
      put(b.dir, `threads/${uuid(1)}/comments/${uuid(3)}.json`, json(commentFile(uuid(3))));
      await Bun.sleep(3500);
      expect((await b.c.thread.get({ id: uuid(1) })).thread.comments).toHaveLength(2);
    } finally {
      b.local.stop();
    }
  });
});

describe("見張り", () => {
  test("1回が失敗したら ERROR を出し、次の回にやり直す", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    putThread(a.dir, uuid(1), uuid(2));
    a.db.$client.exec("ALTER TABLE comment RENAME TO comment_away");
    await a.local.start();
    try {
      expect(a.lines.filter((line) => line.event === "local.scan_failed")).toEqual([
        expect.objectContaining({ level: "error" }),
      ]);
      a.db.$client.exec("ALTER TABLE comment_away RENAME TO comment");
      await Bun.sleep(3500);
      expect(threadIds(a)).toEqual([uuid(1)]);
    } finally {
      a.local.stop();
    }
  });

  test("threads/ そのものが読めなければ、その回をやめて SQLite をそのままにする", async () => {
    if (process.getuid?.() === 0) throw new Error("this test needs a user that file permissions apply to, not root");
    const a = await pc("加藤", { projectName: "サイト" });
    putThread(a.dir, uuid(1), uuid(2));
    await a.local.scan();
    const threads = join(a.dir, "threads");
    chmodSync(threads, 0o000);
    try {
      await expect(a.local.scan()).rejects.toThrow("EACCES");
      expect(threadIds(a)).toEqual([uuid(1)]);
    } finally {
      chmodSync(threads, 0o755);
    }
    await a.local.scan();
    expect(threadIds(a)).toEqual([uuid(1)]);
    // Nothing came or went: the failed scan left the stamps as they were.
    expect(a.lines.filter((line) => line.event === "local.imported")).toHaveLength(1);
  });
});

describe("project.json", () => {
  test("読めないときは前に読めた名前を使い、前の名前もなければ、はじめるで入れた名前で書き直す", async () => {
    const conflicted = '<<<<<<< HEAD\n{ "format": "wild-thread/v1", "name": "A" }\n=======\n';
    const b = await pc("佐藤", { setUp: false });
    put(b.dir, "project.json", conflicted);
    expect((await b.c.site.check()).projectName).toBeNull();
    expect(await reasonOf(b.c.auth.setupLocal({ name: "佐藤" }))).toBe("VALIDATION");
    await b.c.auth.setupLocal({ projectName: "サイト", name: "佐藤" });
    expect(JSON.parse(readFileSync(join(b.dir, "project.json"), "utf8"))).toEqual({
      format: "wild-thread/v1",
      name: "サイト",
    });

    put(b.dir, "project.json", conflicted);
    await b.local.scan();
    expect((await b.c.site.check()).projectName).toBe("サイト");
    expect(skipped(b).at(-1)).toMatchObject({ path: "project.json", reason: expect.stringContaining("not JSON") });

    const c = await pc("田中", { setUp: false });
    put(c.dir, "project.json", json({ format: "wild-thread/v1", name: "前の名前" }));
    expect((await c.c.site.check()).projectName).toBe("前の名前");
    put(c.dir, "project.json", conflicted);
    expect((await c.c.site.check()).projectName).toBe("前の名前");
    await c.c.auth.setupLocal({ projectName: "使わない", name: "田中" });
    expect((await c.c.project.get()).name).toBe("前の名前");
    expect(readFileSync(join(c.dir, "project.json"), "utf8")).toBe(conflicted);
  });

  test("コメントのファイルがあって project.json がない、または読めないときも、はじめるで取り込む", async () => {
    // git removes project.json at the switch to a branch without .wild-thread/, where comments may then be committed.
    const b = await pc("佐藤", { setUp: false });
    putThread(b.dir, uuid(1), uuid(2));
    await b.c.auth.setupLocal({ projectName: "サイト", name: "佐藤" });
    expect(threadIds(b)).toEqual([uuid(1)]);
    expect((await b.c.project.get()).name).toBe("サイト");

    const c = await pc("田中", { setUp: false });
    put(c.dir, "project.json", json({ format: "wild-thread/v1", name: "前の名前" }));
    putThread(c.dir, uuid(1), uuid(2));
    expect((await c.c.site.check()).projectName).toBe("前の名前");
    put(c.dir, "project.json", "<<<<<<< HEAD\n");
    await c.c.auth.setupLocal({ name: "田中" });
    expect(threadIds(c)).toEqual([uuid(1)]);
    expect((await c.c.project.get()).name).toBe("前の名前");
  });
});

describe(".local/ を消して起動し直す", () => {
  test("ファイルから、同じスレッド、コメント、状態ができる", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "一つ目");
    await a.c.thread.reply({ threadId: thread.id, body: "返信" });
    await a.c.thread.resolve({ threadId: thread.id });
    await a.c.thread.uploadScreenshot({ threadId: thread.id, image: webp() });
    await create(a, "二つ目", "/");
    const id = uuid(1);
    put(a.dir, `threads/${thread.id}/comments/${id}.json`, json(commentFile(id)));
    await a.local.scan();
    const snapshot = async (c: ApiClient) => {
      const list = await c.thread.list({ status: "all" });
      const threads = await Promise.all(list.threads.map(async (s) => (await c.thread.get({ id: s.id })).thread));
      return { list, threads };
    };
    const before = await snapshot(a.c);

    rmSync(join(a.dir, ".local"), { recursive: true, force: true });
    const again = await pc("加藤", { dataDir: a.dir });
    expect(await snapshot(again.c)).toEqual(before);
  });
});

describe("インポート（ローカル）", () => {
  test("新しいスレッドは、コメント、記録、thread.json のファイルを書き、あるスレッドには知らないコメントと記録を足す", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "既存");
    const [fresh, first] = [uuid(1), uuid(2)];
    const file = {
      format: "wild-thread/v1",
      threads: [
        {
          id: fresh,
          pagePath: "/",
          anchor,
          status: "resolved",
          comments: [
            { id: first, authorName: "AI", body: "新しい", createdAt: "2026-12-01T10:00:00+09:00" },
            { body: "名前も日時もない" },
          ],
        },
        {
          id: thread.id,
          pagePath: "/pricing",
          anchor,
          status: "resolved",
          comments: [{ id: thread.comments[0]?.id, body: "既存" }, { body: "足す" }],
        },
      ],
    };
    const upload = new File([JSON.stringify(file)], "import.json", { type: "application/json" });
    expect(await a.c.transfer.importJson({ file: upload })).toEqual({ added: 1, updated: 1 });

    const filesOf = (id: string, sub: string) => readdirSync(join(a.dir, "threads", id, sub)).length;
    expect(JSON.parse(readFileSync(join(a.dir, "threads", fresh, "thread.json"), "utf8"))).toMatchObject({
      id: fresh,
      firstCommentId: first,
      createdAt: "2026-12-01T01:00:00.000Z",
      pageVersion: null,
    });
    expect([filesOf(fresh, "comments"), filesOf(fresh, "events")]).toEqual([2, 1]);
    expect([filesOf(thread.id, "comments"), filesOf(thread.id, "events")]).toEqual([2, 1]);
    const events = readdirSync(join(a.dir, "threads", fresh, "events")).map((name) =>
      JSON.parse(readFileSync(join(a.dir, "threads", fresh, "events", name), "utf8")),
    );
    expect(events).toEqual([expect.objectContaining({ type: "resolved", byName: "加藤" })]);

    const b = await pc("佐藤", { setUp: false });
    pull(a.dir, b.dir);
    await b.c.auth.setupLocal({ name: "佐藤" });
    for (const id of [fresh, thread.id]) {
      const [onA, onB] = [(await a.c.thread.get({ id })).thread, (await b.c.thread.get({ id })).thread];
      expect(onB).toEqual(onA);
      expect([onB.status, onB.resolvedBy]).toEqual(["resolved", { id: null, name: "加藤" }]);
    }
  });

  test("thread.json のないフォルダに残った記録があれば、それを見て、ファイルの状態にする", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const id = uuid(1);
    // What a delete racing a resolve leaves: the folder, without thread.json, with the record of the resolve.
    put(
      a.dir,
      `threads/${id}/events/${uuid(2)}.json`,
      json({ format: "wild-thread/v1", id: uuid(2), type: "resolved", byName: "田中", at: "2026-12-10T10:00:00Z" }),
    );
    const file = {
      format: "wild-thread/v1",
      threads: [{ id, pagePath: "/", anchor, status: "open", comments: [{ body: "戻す" }] }],
    };
    const upload = new File([JSON.stringify(file)], "import.json", { type: "application/json" });
    expect(await a.c.transfer.importJson({ file: upload })).toEqual({ added: 1, updated: 0 });
    expect((await a.c.thread.get({ id })).thread.status).toBe("open");
    expect(readdirSync(join(a.dir, "threads", id, "events"))).toHaveLength(2);
  });

  test("新しいスレッドにコメントがなければ INVALID_IMPORT_FILE で、どのファイルも書かない", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const before = repoFiles(a.dir);
    const file = {
      format: "wild-thread/v1",
      threads: [
        { id: uuid(1), pagePath: "/", anchor, status: "open", comments: [{ body: "書かれない" }] },
        { id: uuid(2), pagePath: "/", anchor, status: "open", comments: [] },
      ],
    };
    const upload = new File([JSON.stringify(file)], "import.json", { type: "application/json" });
    expect(await reasonOf(a.c.transfer.importJson({ file: upload }))).toBe("INVALID_IMPORT_FILE");
    expect(repoFiles(a.dir)).toEqual(before);
  });
});

describe("起動時の確かめ", () => {
  test("動き方とデータの置き場が合わなければ止める", () => {
    const check = (mode: Config["mode"], name: string) => {
      const dataDir = tempDataDir();
      put(dataDir, name, "");
      return () => assertDataDirMatchesMode({ mode, dataDir });
    };
    expect(check("shared", "project.json")).toThrow("holds the local mode's comment files");
    expect(check("shared", "threads/x")).toThrow("holds the local mode's comment files");
    expect(check("local", "wild-thread.sqlite")).toThrow("holds a shared server's data");
    expect(check("local", "secret")).toThrow("holds a shared server's data");
    expect(check("shared", "wild-thread.sqlite")).not.toThrow();
    expect(check("local", "project.json")).not.toThrow();
    expect(check("local", ".local")).toThrow(".local is a symbolic link or a file");
    const linked = tempDataDir();
    symlinkSync(tempDataDir(), join(linked, ".local"));
    expect(() => assertDataDirMatchesMode({ mode: "local", dataDir: linked })).toThrow("symbolic link");
    // To a place that git does not ignore, and where there is nothing yet.
    const linkedFile = tempDataDir();
    mkdirSync(join(linkedFile, ".local"));
    symlinkSync("../screenshots/x", join(linkedFile, ".local", "work.sqlite"));
    expect(() => assertDataDirMatchesMode({ mode: "local", dataDir: linkedFile })).toThrow("symbolic link");
    expect(check("local", ".local/work.sqlite")).not.toThrow();
  });

  test("サーバーは起動せず、server.start_failed を出して終わる", async () => {
    const dataDir = tempDataDir();
    put(dataDir, "secret", "x");
    const proc = Bun.spawn(["bun", join(import.meta.dir, "..", "index.ts")], {
      env: { ...process.env, WILD_THREAD_MODE: "local", DATA_DIR: dataDir, PORT: "45932", LOG_LEVEL: "info" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await proc.exited).toBe(1);
    const out = await new Response(proc.stdout).text();
    expect(out).toContain('"event":"server.start_failed"');
    expect(out).toContain("holds a shared server's data");
    expect(existsSync(join(dataDir, ".local"))).toBe(false);
  });

  test("書きかけの一時ファイルを消し、ほかのファイルとリンクの先は残す", async () => {
    const dataDir = tempDataDir();
    const id = uuid(1);
    const temps = [
      "..gitignore.tmp",
      ".project.json.tmp",
      `threads/${id}/.thread.json.tmp`,
      `threads/${id}/comments/.${uuid(2)}.json.tmp`,
      `threads/${id}/events/.${uuid(3)}.json.tmp`,
      `screenshots/.${id}.webp.tmp`,
    ];
    for (const rel of temps) put(dataDir, rel, "x");
    put(dataDir, `threads/${id}/comments/${uuid(2)}.json`, "{}");
    const outside = tempDataDir();
    put(outside, ".kept.tmp", "x");
    symlinkSync(outside, join(dataDir, `threads/${uuid(9)}`));
    expect(await removeTempFiles(dataDir)).toBe(temps.length);
    for (const rel of temps) expect([rel, existsSync(join(dataDir, rel))]).toEqual([rel, false]);
    expect(existsSync(join(dataDir, `threads/${id}/comments/${uuid(2)}.json`))).toBe(true);
    expect(existsSync(join(outside, ".kept.tmp"))).toBe(true);

    // Nor through threads/ when it is a link itself.
    const linked = tempDataDir();
    put(outside, `threads/${id}/.thread.json.tmp`, "x");
    symlinkSync(join(outside, "threads"), join(linked, "threads"));
    expect(await removeTempFiles(linked)).toBe(0);
    expect(existsSync(join(outside, `threads/${id}/.thread.json.tmp`))).toBe(true);
  });

  test("動き方を合わせて起動すると、.gitignore を作り、一時ファイルを消してから DB を作る", async () => {
    const dataDir = tempDataDir();
    put(dataDir, ".project.json.tmp", "x");
    const proc = Bun.spawn(["bun", join(import.meta.dir, "..", "index.ts")], {
      env: { ...process.env, WILD_THREAD_MODE: "local", DATA_DIR: dataDir, PORT: "45933", LOG_LEVEL: "info" },
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const deadline = Date.now() + 10_000;
      while (!existsSync(join(dataDir, ".local", "work.sqlite")) && Date.now() < deadline) await Bun.sleep(50);
      expect(readFileSync(join(dataDir, ".gitignore"), "utf8")).toBe(".local/\n*.tmp\n");
      expect(existsSync(join(dataDir, ".project.json.tmp"))).toBe(false);
      expect(existsSync(join(dataDir, ".local", "work.sqlite"))).toBe(true);
    } finally {
      proc.kill();
      await proc.exited;
    }
  });
});

describe("0.2.0 以前の作業用の SQLite", () => {
  /** Runs index.ts on `dataDir` while `use` calls it; returns its log lines. */
  async function serve(
    dataDir: string,
    port: number,
    use: (c: ApiClient) => Promise<void> = async () => {},
    mode: Config["mode"] = "local",
  ) {
    const proc = Bun.spawn(["bun", join(import.meta.dir, "..", "index.ts")], {
      env: { ...process.env, WILD_THREAD_MODE: mode, DATA_DIR: dataDir, PORT: String(port), LOG_LEVEL: "info" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const origin = `http://localhost:${port}`;
    const isUp = () =>
      fetch(`${origin}/healthz`).then(
        (res) => res.ok,
        () => false,
      );
    try {
      while (proc.exitCode === null && !(await isUp())) await Bun.sleep(50);
      await use(createORPCClient(new RPCLink({ url: `${origin}/rpc`, headers: { Origin: origin } })));
    } finally {
      proc.kill();
      await proc.exited;
    }
    const out = await new Response(proc.stdout).text();
    return out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  }

  test("3つのファイルだけを消し、.local/ のほかのファイルとリンクの先は残す", async () => {
    const dataDir = tempDataDir();
    const outside = tempDataDir();
    put(outside, "linked", "x");
    const others = [".gitignore", "work.sqlite", "work.sqlite-shm", "work.sqlite-wal"];
    for (const name of ["wild-thread.sqlite", "wild-thread.sqlite-wal", ...others]) put(dataDir, `.local/${name}`, "x");
    symlinkSync(join(outside, "linked"), join(dataDir, ".local", "wild-thread.sqlite-shm"));
    expect(await removeOldDatabase(dataDir)).toEqual({ removed: 3, kept: [], error: undefined });
    expect(readdirSync(join(dataDir, ".local")).sort()).toEqual(others);
    expect(existsSync(join(outside, "linked"))).toBe(true);

    expect(await removeOldDatabase(dataDir)).toEqual({ removed: 0, kept: [], error: undefined });
    // The first start of all, without .local/.
    expect(await removeOldDatabase(tempDataDir())).toEqual({ removed: 0, kept: [], error: undefined });
  });

  test("ほかの人の SQLite があっても、その人としてではなく、はじめるで入れた名前とファイルのコメントで始める", async () => {
    const a = await pc("加藤", { projectName: "サイト" });
    const { thread } = await create(a, "加藤のコメント");
    // 佐藤 has switched to the branch in which 加藤 committed the working SQLite.
    const dataDir = tempDataDir();
    pull(a.dir, dataDir);
    mkdirSync(join(dataDir, ".local"));
    a.db.$client.query("VACUUM INTO ?").run(join(dataDir, ".local", "wild-thread.sqlite"));

    const lines = await serve(dataDir, 45934, async (c) => {
      expect(await c.site.check()).toMatchObject({ needsSetup: true, projectName: "サイト" });
      await c.auth.setupLocal({ name: "佐藤" });
      await c.thread.reply({ threadId: thread.id, body: "佐藤の返信" });
      expect((await c.thread.get({ id: thread.id })).thread.comments).toMatchObject([
        { authorName: "加藤", body: "加藤のコメント" },
        { authorName: "佐藤", body: "佐藤の返信" },
      ]);
    });
    expect(lines).toContainEqual(
      expect.objectContaining({ level: "info", event: "local.old_database_removed", files: 1 }),
    );
    expect(existsSync(join(dataDir, ".local", "wild-thread.sqlite"))).toBe(false);
  });

  test("消せないもの（同じ名前のフォルダ）があっても、WARN を出して起動する", async () => {
    const dataDir = tempDataDir();
    put(dataDir, ".local/wild-thread.sqlite/x", "x");
    put(dataDir, ".local/wild-thread.sqlite-wal", "x");
    const lines = await serve(dataDir, 45935, async (c) => {
      expect(await c.site.check()).toMatchObject({ needsSetup: true });
    });
    expect(lines).toContainEqual(
      expect.objectContaining({ level: "info", event: "local.old_database_removed", files: 1 }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: "warn",
        event: "local.old_database_kept",
        paths: [".local/wild-thread.sqlite"],
        error: expect.objectContaining({ message: expect.stringContaining("EISDIR") }),
      }),
    );
    expect(existsSync(join(dataDir, ".local", "wild-thread.sqlite", "x"))).toBe(true);
  });

  test(".gitignore を確かめる前に消す（ディスクがいっぱいでも、空いた容量で起動できるように）", async () => {
    const dataDir = tempDataDir();
    put(dataDir, ".local/wild-thread.sqlite", "x");
    // Stops the start at the check of .gitignore.
    symlinkSync("project.json", join(dataDir, ".gitignore"));
    const lines = await serve(dataDir, 45936);
    expect(lines.at(-1)).toMatchObject({ event: "server.start_failed" });
    expect(existsSync(join(dataDir, ".local", "wild-thread.sqlite"))).toBe(false);
  });

  test("共有のサーバーは .local/ に触れない", async () => {
    const dataDir = tempDataDir();
    put(dataDir, ".local/wild-thread.sqlite", "x");
    const lines = await serve(dataDir, 45937, undefined, "shared");
    expect(lines).toContainEqual(expect.objectContaining({ event: "server.started", mode: "shared" }));
    expect(readdirSync(join(dataDir, ".local"))).toEqual(["wild-thread.sqlite"]);
  });
});

describe("LocalSync を直接", () => {
  test("はじめる前の scan は何もしない", async () => {
    const dataDir = tempDataDir();
    const db = migratedDb(join(dataDir, ".local", "work.sqlite"));
    putThread(dataDir, uuid(1), uuid(2));
    await new LocalSync({ db, log: memoryLogger("error").log, dataDir }).scan();
    expect(db.select().from(t.thread).all()).toEqual([]);
  });
});
