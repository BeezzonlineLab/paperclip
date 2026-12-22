export interface NextcloudReaderConfig {
  baseUrl: string;
  username: string;
  appPassword: string;
  mode?: "scoped";
  groups?: string[];
}

export interface NextcloudUserSnapshot {
  uid: string;
  enabled: boolean;
  groups: string[];
}

async function readOcsData(
  config: NextcloudReaderConfig,
  path: string,
  fetcher: typeof fetch = fetch,
  allowMissingUser = false,
) {
  const base = new URL(config.baseUrl);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash ||
      !config.username || !config.appPassword) {
    throw new Error("Invalid Nextcloud reader configuration or user ID");
  }
  const url = `${base.href.replace(/\/$/, "")}/ocs/v1.php/cloud/${path}?format=json`;
  const response = await fetcher(url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      "OCS-APIRequest": "true",
      Authorization: `Basic ${Buffer.from(`${config.username}:${config.appPassword}`).toString("base64")}`,
      Accept: "application/json",
    },
  });
  if (!response.ok && !(allowMissingUser && response.status === 404)) throw new Error("Nextcloud user request failed");
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("ocs" in body)) throw new Error("Invalid OCS response");
  const ocs = body.ocs as { meta?: { status?: unknown; statuscode?: unknown; message?: unknown }; data?: unknown };
  // Nextcloud v1 uses OCS 998 (not HTTP 404) for OCSNotFoundException.
  if (allowMissingUser && response.ok && ocs?.meta?.status === "failure" &&
      String(ocs.meta.statuscode) === "998" && ocs.meta.message === "User does not exist") return null;
  if (!ocs || ocs.meta?.status !== "ok" || String(ocs.meta.statuscode) !== "100" ||
      !ocs.data || typeof ocs.data !== "object") throw new Error("Nextcloud OCS request failed");
  return ocs.data as { id?: unknown; enabled?: unknown; groups?: unknown };
}

export async function readNextcloudUser(
  config: NextcloudReaderConfig,
  uid: string,
  fetcher: typeof fetch = fetch,
): Promise<NextcloudUserSnapshot> {
  const user = await lookupNextcloudUser(config, uid, fetcher);
  if (!user) throw new Error("Nextcloud user does not exist");
  return user;
}

export async function lookupNextcloudUser(
  config: NextcloudReaderConfig, uid: string, fetcher: typeof fetch = fetch,
): Promise<NextcloudUserSnapshot | null> {
  if (!uid || uid === "." || uid === ".." || /[/\\]/.test(uid)) {
    throw new Error("Invalid Nextcloud user ID");
  }
  if (config.mode === "scoped") {
    const base = new URL(config.baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash ||
        !config.username || !config.appPassword || !config.groups?.includes("paperclip-access")) {
      throw new Error("Invalid scoped Nextcloud reader");
    }
    const response = await fetcher(`${base.href.replace(/\/$/, "")}/index.php/apps/paperclip_access/api/v1/users/${encodeURIComponent(uid)}`, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Basic ${Buffer.from(`${config.username}:${config.appPassword}`).toString("base64")}`, Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Scoped Nextcloud request failed");
    const data = await response.json() as { version?: unknown; reader?: unknown; uid?: unknown; exists?: unknown; enabled?: unknown; groups?: unknown };
    if (data.version !== 1 || data.reader !== config.username || data.uid !== uid || typeof data.exists !== "boolean") {
      throw new Error("Invalid scoped Nextcloud identity");
    }
    if (!data.exists) return null;
    if (typeof data.enabled !== "boolean" || !Array.isArray(data.groups) ||
        !data.groups.every((g): g is string => typeof g === "string" && config.groups!.includes(g))) {
      throw new Error("Incomplete scoped Nextcloud response");
    }
    return { uid, enabled: data.enabled, groups: [...new Set(data.groups)] };
  }
  // A subadmin or ordinary user cannot establish complete visibility for arbitrary users.
  const reader = await readOcsData(config, "user", fetcher);
  if (!reader || reader.id !== config.username || !Array.isArray(reader.groups) || !reader.groups.includes("admin")) {
    throw new Error("Complete Nextcloud group visibility not established");
  }
  const data = await readOcsData(config, `users/${encodeURIComponent(uid)}`, fetcher, true);
  if (!data) return null;
  if (data.id !== uid || typeof data.enabled !== "boolean" || !Array.isArray(data.groups) ||
      !data.groups.every((group): group is string => typeof group === "string" && group.length > 0)) {
    throw new Error("Incomplete or mismatched Nextcloud user");
  }
  return { uid, enabled: data.enabled, groups: [...new Set(data.groups)] };
}
