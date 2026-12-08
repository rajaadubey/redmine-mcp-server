// Run: npx tsx src/redmine.test.ts
import assert from "node:assert";
import { writeFileSync, readFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const dir = mkdtempSync(join(tmpdir(), "redmine-mcp-"));
process.env.REDMINE_MCP_CONFIG = join(dir, "config.json");
process.env.REDMINE_MCP_LOG_DIR = join(dir, "logs");

const { RedmineClient } = await import("./redmine.js");
const { log, logFileFor } = await import("./logger.js");
const { loadConfig } = await import("./config.js");

const calls: { url: string; method: string; body?: string }[] = [];
globalThis.fetch = (async (url: URL, init: RequestInit) => {
  calls.push({ url: url.toString(), method: init.method!, body: init.body as string });
  return new Response(JSON.stringify({
      issues: [],
      results: [],
      users: [],
      memberships: [],
      total_count: 0,
      issue: { id: 1 },
      project: { id: 1, issue_custom_fields: [] },
      versions: [],
      issue_categories: [],
      time_entry: { id: 1, hours: 1.5, spent_on: "2026-09-09" },
    }), {
    status: 200,
  });
}) as typeof fetch;

const c = new RedmineClient("https://redmine.example.com/", "key");

await c.listIssues({ projectId: "web", subject: "login bug", statusId: "open" });
assert.match(calls.at(-1)!.url, /project_id=web/);
assert.match(calls.at(-1)!.url, /subject=%7Elogin\+bug/, "subject must be sent as ~substring");

await c.search({ q: "timeout", projectId: "web", scope: { issues: true, wiki_pages: true } });
assert.match(calls.at(-1)!.url, /\/projects\/web\/search\.json/);
assert.match(calls.at(-1)!.url, /wiki_pages=1/);
assert.doesNotMatch(calls.at(-1)!.url, /news=/, "unset scopes must be omitted, not sent as 0");

await c.search({ q: "timeout" });
assert.match(calls.at(-1)!.url, /^https:\/\/redmine\.example\.com\/search\.json/);

await c.createIssue({ project_id: "web", subject: "hi", tracker_id: 2 });
assert.equal(calls.at(-1)!.method, "POST");
assert.deepEqual(JSON.parse(calls.at(-1)!.body!), {
  issue: { project_id: "web", subject: "hi", tracker_id: 2 },
});

await c.createIssue({
  project_id: "web",
  subject: "cf",
  status_id: 3,
  category_id: 4,
  fixed_version_id: 8,
  custom_fields: [{ id: 12, value: "abc" }, { id: 13, value: ["x", "y"] }],
});
assert.deepEqual(JSON.parse(calls.at(-1)!.body!), {
  issue: {
    project_id: "web",
    subject: "cf",
    status_id: 3,
    category_id: 4,
    fixed_version_id: 8,
    custom_fields: [{ id: 12, value: "abc" }, { id: 13, value: ["x", "y"] }],
  },
});

await c.getProject("web");
assert.match(calls.at(-1)!.url, /\/projects\/web\.json\?include=trackers%2Cissue_custom_fields/);

await c.listVersions("web");
assert.match(calls.at(-1)!.url, /\/projects\/web\/versions\.json/);

await c.createTimeEntry({ issue_id: 5, hours: 1.5, activity_id: 9, comments: "work" });
assert.equal(calls.at(-1)!.method, "POST");
assert.deepEqual(JSON.parse(calls.at(-1)!.body!), {
  time_entry: { issue_id: 5, hours: 1.5, activity_id: 9, comments: "work" },
});

await c.listUsers({ name: "raja" });
assert.match(calls.at(-1)!.url, /\/users\.json\?name=raja/);

await c.listProjectMembers("web");
assert.match(calls.at(-1)!.url, /\/projects\/web\/memberships\.json/);

await c.listIssues({ projectId: 26, statusId: "*", queryId: 70, filters: { cf_13: "Android", created_on: ">=2026-01-01", tracker_id: undefined } });
assert.match(calls.at(-1)!.url, /cf_13=Android/);
assert.match(calls.at(-1)!.url, /created_on=%3E%3D2026-01-01/, "operator prefix must reach Redmine encoded");
assert.match(calls.at(-1)!.url, /query_id=70/);
assert.doesNotMatch(calls.at(-1)!.url, /tracker_id/, "undefined filters must be omitted");

await c.createRelation(5, { issue_to_id: 6, relation_type: "blocks" });
assert.match(calls.at(-1)!.url, /\/issues\/5\/relations\.json$/);
assert.deepEqual(JSON.parse(calls.at(-1)!.body!), { relation: { issue_to_id: 6, relation_type: "blocks" } });

await c.updateIssue(5, { custom_fields: [{ id: 13, value: ["a", "b"] }] });
assert.equal(calls.at(-1)!.method, "PUT");
assert.deepEqual(JSON.parse(calls.at(-1)!.body!), { issue: { custom_fields: [{ id: 13, value: ["a", "b"] }] } });

await c.listTimeEntries({ userId: "me", from: "2026-11-01" });
assert.match(calls.at(-1)!.url, /time_entries\.json\?user_id=me&from=2026-11-01/);

// Config file is used when env vars are absent, and env wins when present.
writeFileSync(process.env.REDMINE_MCP_CONFIG!, JSON.stringify({ url: "https://file", apiKey: "fk" }));
delete process.env.REDMINE_URL;
delete process.env.REDMINE_API_KEY;
assert.deepEqual(loadConfig(), { url: "https://file", apiKey: "fk" });
process.env.REDMINE_URL = "https://env";
assert.equal(loadConfig().url, "https://env", "env must override the config file");
delete process.env.REDMINE_URL;

// Secrets must never reach the log.
log("info", "probe", { api_key: "topsecret", nested: { token: "topsecret" }, keep: "visible" });
assert.match(logFileFor(new Date(2026, 11, 8, 23, 59))!, /logs\/redmine-mcp-2026-12-08\.log$/, "local date names the file");
const written = readFileSync(logFileFor()!, "utf8");
assert.doesNotMatch(written, /topsecret/, "secret-looking fields must be redacted");
assert.match(written, /"keep":"visible"/);

console.log(`ok — ${calls.length} requests checked`);
