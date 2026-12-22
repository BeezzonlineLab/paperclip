import { createHash, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { ManagedAccessRequest } from "../services/nextcloud-managed-access-policy.js";
import { lookupNextcloudUser, type NextcloudReaderConfig, type NextcloudUserSnapshot } from "../services/nextcloud-provisioning-reader.js";

export interface NextcloudSyncConfig {
  token: string;
  issuer: string;
  companyIds: string[];
  groups?: Record<string, string>;
  reader?: NextcloudReaderConfig;
}

const payload = z.object({
  companyId: z.string().uuid(), userId: z.string().min(1).max(256),
  subject: z.string().min(1).max(512), groupId: z.string().min(1).max(256),
}).strict();

export function nextcloudSyncConfig(env: NodeJS.ProcessEnv = process.env): NextcloudSyncConfig | null {
  if (env.PAPERCLIP_NEXTCLOUD_SYNC_ENABLED !== "true") return null;
  return readNextcloudAccessConfig(env, true);
}

// Preview requires reader configuration, but never a machine write token.
export function nextcloudPreviewConfig(env: NodeJS.ProcessEnv = process.env): NextcloudSyncConfig | null {
  if (env.PAPERCLIP_NEXTCLOUD_PREVIEW_ENABLED !== "true") return null;
  return readNextcloudAccessConfig(env, false);
}

function readNextcloudAccessConfig(env: NodeJS.ProcessEnv, write: boolean): NextcloudSyncConfig {
  if (env.PAPERCLIP_NEXTCLOUD_READER_MODE !== "scoped") {
    throw new Error("Nextcloud sync requires a scoped read-only reader");
  }
  const config = parseNextcloudSyncConfig(env, write);
  const groups = z.record(z.string().uuid(), z.string().min(1)).parse(JSON.parse(env.PAPERCLIP_NEXTCLOUD_SYNC_GROUPS ?? "{}"));
  const reader = { baseUrl: env.PAPERCLIP_NEXTCLOUD_READER_URL ?? "", mode: "scoped" as const,
    username: env.PAPERCLIP_NEXTCLOUD_READER_USER ?? "", appPassword: env.PAPERCLIP_NEXTCLOUD_READER_PASSWORD ?? "",
    groups: [...new Set(["paperclip-access", ...Object.values(groups)])] };
  const url = new URL(reader.baseUrl);
  if (!config || url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.origin !== new URL(config.issuer).origin || !reader.username || !reader.appPassword ||
      config.companyIds.some(id => !groups[id])) throw new Error("Invalid Nextcloud sync configuration");
  return { ...config, token: write ? config.token : "", groups, reader };
}

/* Configuration contract for the future verified ingress. */
export function parseNextcloudSyncConfig(env: NodeJS.ProcessEnv, write = true): NextcloudSyncConfig | null {
  if (write && env.PAPERCLIP_NEXTCLOUD_SYNC_ENABLED !== "true") return null;
  const token = env.PAPERCLIP_NEXTCLOUD_SYNC_TOKEN;
  const issuer = env.PAPERCLIP_NEXTCLOUD_OIDC_ISSUER;
  const companyIds = (env.PAPERCLIP_NEXTCLOUD_SYNC_COMPANY_IDS ?? "").split(",").map(id => id.trim()).filter(Boolean);
  if ((write && (!token || token.length < 32)) || !issuer || !issuer.startsWith("https://") || !companyIds.length ||
      !companyIds.every(id => z.string().uuid().safeParse(id).success)) {
    throw new Error("Invalid Nextcloud sync configuration");
  }
  return { token: write ? token! : "", issuer, companyIds };
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function nextcloudSyncRoutes(
  config: NextcloudSyncConfig | null,
  reconcile: (input: ManagedAccessRequest, verifyEntitlement: () => Promise<boolean>) => Promise<string>,
  readUser: (config: NextcloudReaderConfig, uid: string) => Promise<NextcloudUserSnapshot | null> = lookupNextcloudUser,
  sweep?: () => Promise<string[]>,
) {
  const router = Router();
  if (!config) return router;
  router.post("/internal/nextcloud/orphans", async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const header = req.get("Authorization") ?? "";
    if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(config.token))) {
      res.status(401).json({ error: "Unauthorized" }); return;
    }
    if (!sweep) { res.status(503).json({ error: "Sweep unavailable" }); return; }
    try { res.json({ results: await sweep() }); } catch (error) { next(error); }
  });
  router.post("/internal/nextcloud/access", async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const header = req.get("Authorization") ?? "";
    if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(config.token))) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const parsed = payload.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid request" }); return; }
    if (!config.companyIds.includes(parsed.data.companyId)) { res.status(403).json({ error: "Company not allowed" }); return; }
    const group = config.groups?.[parsed.data.companyId];
    if (!group || !config.reader) { res.status(503).json({ error: "Entitlement verification unavailable" }); return; }
    if (parsed.data.groupId !== group) { res.status(409).json({ error: "Group mapping mismatch" }); return; }
    try {
      const readerUrl = new URL(config.reader.baseUrl);
      if (readerUrl.origin !== new URL(config.issuer).origin) throw new Error("Invalid Nextcloud reader origin");
      const reader = config.reader;
      const verify = async () => {
        const user = await readUser(reader, parsed.data.subject);
        return !!user && user.enabled && user.groups.includes("paperclip-access") && user.groups.includes(group);
      };
      const { groupId: _groupId, ...identity } = parsed.data;
      const result = await reconcile({ ...identity, issuer: config.issuer, desired: false }, verify);
      res.json({ result });
    } catch (error) { next(error); }
  });
  return router;
}
