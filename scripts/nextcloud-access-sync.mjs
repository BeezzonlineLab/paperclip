import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Invalid HTTPS URL");
  return url.href.replace(/\/$/, "");
}

export function validateMapping(config) {
  if (!Array.isArray(config?.mapping) || !config.mapping.length || !Array.isArray(config?.bindings) || !config.bindings.length) {
    throw new Error("Missing mapping or bindings");
  }
  const companies = new Set();
  for (const { groupId, companyId } of config.mapping) {
    if (typeof groupId !== "string" || !groupId || !uuid.test(companyId) || companies.has(companyId)) throw new Error("Invalid company mapping");
    companies.add(companyId);
  }
  const seen = [new Set(), new Set(), new Set()];
  for (const binding of config.bindings) {
    if (binding.uid !== binding.subject) throw new Error("Unverified Nextcloud subject binding");
    for (const [index, key] of ["uid", "subject", "userId"].entries()) {
      const value = binding[key];
      if (typeof value !== "string" || !value || seen[index].has(value) || (key === "uid" && (value === "." || value === ".." || /[/\\]/.test(value)))) throw new Error("Invalid identity binding");
      seen[index].add(value);
    }
  }
  return config;
}

export async function syncNextcloudAccess({ config, env = process.env, fetcher = fetch }) {
  validateMapping(config);
  const nextcloud = httpsUrl(env.NEXTCLOUD_URL);
  const paperclip = httpsUrl(env.PAPERCLIP_URL);
  const apply = env.NEXTCLOUD_SYNC_APPLY === "true";
  if (apply) {
    if (!env.PAPERCLIP_SYNC_TOKEN) throw new Error("Missing Paperclip sync token");
    const results = [];
    for (const binding of config.bindings) {
      for (const entry of config.mapping) {
        const response = await fetcher(`${paperclip}/api/internal/nextcloud/access`, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
          headers: { Authorization: `Bearer ${env.PAPERCLIP_SYNC_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ companyId: entry.companyId, groupId: entry.groupId, userId: binding.userId, subject: binding.subject }),
        });
        results.push(response.ok ? await response.json() : { conflict: true });
      }
    }
    const sweep = await fetcher(`${paperclip}/api/internal/nextcloud/orphans`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${env.PAPERCLIP_SYNC_TOKEN}` },
    });
    if (!sweep.ok) throw new Error("Paperclip orphan reconciliation failed");
    const orphanResults = await sweep.json();
    if (results.some(result => result.conflict) || !Array.isArray(orphanResults.results) || orphanResults.results.includes("conflict")) {
      throw new Error("Paperclip orphan reconciliation needs review");
    }
    return { mode: "apply", reconciled: results.length };
  }
  if (!env.NEXTCLOUD_USERNAME || !env.NEXTCLOUD_APP_PASSWORD) throw new Error("Missing credentials");
  const auth = `Basic ${Buffer.from(`${env.NEXTCLOUD_USERNAME}:${env.NEXTCLOUD_APP_PASSWORD}`).toString("base64")}`;
  const allowedGroups = new Set(["paperclip-access", ...config.mapping.map(entry => entry.groupId)]);
  const intents = [];
  for (const binding of config.bindings) {
    const response = await fetcher(`${nextcloud}/index.php/apps/paperclip_access/api/v1/users/${encodeURIComponent(binding.uid)}`, {
      headers: { Authorization: auth, Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("Nextcloud read failed");
    const user = await response.json();
    if (user?.version !== 1 || user.reader !== env.NEXTCLOUD_USERNAME || user.uid !== binding.uid ||
        typeof user.exists !== "boolean" || (user.exists && (typeof user.enabled !== "boolean" ||
        !Array.isArray(user.groups) || !user.groups.every(g => typeof g === "string" && allowedGroups.has(g))))) {
      throw new Error("Incomplete Nextcloud response");
    }
    for (const entry of config.mapping) {
      intents.push({ companyId: entry.companyId, userId: binding.userId, subject: binding.subject,
        desired: user.exists && user.enabled && user.groups.includes("paperclip-access") && user.groups.includes(entry.groupId) });
    }
  }
  // Preview is an intention only; no Paperclip access is read or changed here.
  return { mode: "preview", intents: intents.length, desiredActive: intents.filter(i => i.desired).length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = JSON.parse(await readFile(process.env.NEXTCLOUD_SYNC_MAPPING_FILE, "utf8"));
    console.log(JSON.stringify(await syncNextcloudAccess({ config })));
  } catch {
    console.error("Nextcloud sync failed; check configuration and service availability");
    process.exitCode = 1;
  }
}
