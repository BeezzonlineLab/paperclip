import assert from "node:assert/strict";
import test from "node:test";
import { syncNextcloudAccess, validateMapping } from "./nextcloud-access-sync.mjs";

const config = { mapping: [{ groupId: "KDL", companyId: "11111111-1111-4111-8111-111111111111" }],
  bindings: [{ uid: "uid", subject: "uid", userId: "pc" }] };
const env = { NEXTCLOUD_URL: "https://nc.test", PAPERCLIP_URL: "https://pc.test", NEXTCLOUD_USERNAME: "reader", NEXTCLOUD_APP_PASSWORD: "test" };
const source = () => Response.json({ version: 1, reader: "reader", uid: "uid", exists: true, enabled: true, groups: ["KDL", "paperclip-access"] });

test("preview reads Nextcloud without sending writes", async () => {
  const calls = [];
  const result = await syncNextcloudAccess({ config, env, fetcher: async (...args) => { calls.push(args); return source(); } });
  assert.deepEqual(result, { mode: "preview", intents: 1, desiredActive: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://nc.test/index.php/apps/paperclip_access/api/v1/users/uid");
});

test("failed source reads prevent a preview", async () => {
  const calls = [];
  const two = { ...config, bindings: [...config.bindings, { uid: "other", subject: "other", userId: "other" }] };
  await assert.rejects(syncNextcloudAccess({ config: two, env,
    fetcher: async (...args) => { calls.push(args); return source(); } }));
  assert.equal(calls.length, 2);
  assert.ok(calls.every(([url]) => url.startsWith("https://nc.test/")));
});

test("apply requires a token and delegates authorization to Paperclip", async () => {
  const calls = [];
  await assert.rejects(syncNextcloudAccess({ config, env: { ...env, NEXTCLOUD_SYNC_APPLY: "true" },
    fetcher: async (...args) => { calls.push(args); return source(); } }));
  assert.equal(calls.length, 0);
  const result = await syncNextcloudAccess({ config, env: { ...env, NEXTCLOUD_SYNC_APPLY: "true", PAPERCLIP_SYNC_TOKEN: "test" },
    fetcher: async (...args) => { calls.push(args); return Response.json({ results: [] }); } });
  assert.deepEqual(result, { mode: "apply", reconciled: 1 });
  assert.equal(calls.length, 2);
});

test("rejects duplicate identity bindings", () => {
  assert.throws(() => validateMapping({ ...config, bindings: [...config.bindings, ...config.bindings] }));
});
