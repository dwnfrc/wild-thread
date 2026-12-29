// The schema is defined in docs/02-01_system-design-doc.md, section 6. Change it there first.
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const now = sql`(unixepoch() * 1000)`;
const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

// ---- Better Auth tables (with role and removed_at added) ----
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  role: text("role", { enum: ["owner", "member", "guest"] }).notNull(),
  removedAt: timestamp("removed_at"),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  password: text("password"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

// ---- wild-thread tables ----
export const project = sqliteTable("project", {
  id: integer("id").primaryKey(), // one row per server (id = 1)
  name: text("name").notNull(),
  mode: text("mode", { enum: ["shared", "local"] }).notNull(), // ADR-024. Fixed at setup, never changed
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const projectUrl = sqliteTable(
  "project_url",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    url: text("url").notNull(), // registration rules: design-spec 6.4
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("project_url_unique").on(t.projectId, t.url)],
);

export const inviteLink = sqliteTable(
  "invite_link",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["member", "guest"] }).notNull(),
    token: text("token").notNull().unique(), // 32 random bytes, base64url
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [index("invite_link_role").on(t.projectId, t.role)],
);

/** Keys for AI agents (/agent/*). Deleting one only sets revoked_at, so that its replies keep their mark. */
export const agentKey = sqliteTable("agent_key", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(), // SHA-256 of the key; the key itself is never stored
  lastUsedAt: timestamp("last_used_at"),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").notNull().default(now),
});

export const thread = sqliteTable(
  "thread",
  {
    id: text("id").primaryKey(), // UUID v7 (ADR-022)
    projectId: integer("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    pagePath: text("page_path").notNull(), // ADR-021
    anchorVersion: integer("anchor_version").notNull().default(1), // ADR-010
    firstCommentId: text("first_comment_id").notNull(), // kept so that comparing creation times cannot swap the first comment
    anchorKind: text("anchor_kind", { enum: ["element", "text"] }).notNull(),
    anchorSelector: text("anchor_selector").notNull(),
    anchorText: text("anchor_text").notNull(),
    anchorPrefix: text("anchor_prefix"),
    anchorSuffix: text("anchor_suffix"),
    screenshotPath: text("screenshot_path"), // relative to DATA_DIR (screenshots/<id>.webp); null when there is none
    pageVersion: text("page_version"),
    status: text("status", { enum: ["open", "resolved"] })
      .notNull()
      .default("open"),
    resolvedBy: text("resolved_by").references(() => user.id, { onDelete: "set null" }),
    resolvedByName: text("resolved_by_name"), // in local mode, records from other PCs have no resolved_by
    resolvedAt: timestamp("resolved_at"),
    anchorStatus: text("anchor_status", { enum: ["unchecked", "found", "lost"] })
      .notNull()
      .default("unchecked"),
    anchorCheckedAt: timestamp("anchor_checked_at"),
    lostAt: timestamp("lost_at"), // when the anchor was first lost; measured for the KPI (section 11)
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().default(now),
    updatedAt: timestamp("updated_at").notNull().default(now),
  },
  (t) => [
    index("thread_page").on(t.projectId, t.pagePath, t.status),
    index("thread_updated").on(t.projectId, t.status, t.updatedAt),
  ],
);

export const comment = sqliteTable(
  "comment",
  {
    id: text("id").primaryKey(), // UUID v7
    threadId: text("thread_id")
      .notNull()
      .references(() => thread.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    agentKeyId: integer("agent_key_id").references(() => agentKey.id), // an agent's reply only; user_id is null then
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [index("comment_thread").on(t.threadId, t.createdAt)],
);

export const loginCode = sqliteTable("login_code", {
  codeHash: text("code_hash").primaryKey(), // SHA-256 of the code; the code itself is never stored
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  returnOrigin: text("return_origin").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").notNull().default(now),
});
