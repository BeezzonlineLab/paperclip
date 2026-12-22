import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { nextcloudPreviewConfig, nextcloudSyncConfig, parseNextcloudSyncConfig, nextcloudSyncRoutes } from "../routes/nextcloud-sync.js";

const config = { token: "a".repeat(32), issuer: "https://nc.test", companyIds: ["11111111-1111-4111-8111-111111111111"],
  groups: { "11111111-1111-4111-8111-111111111111": "KDL" },
  reader: { baseUrl: "https://nc.test", username: "reader", appPassword: "test" } };
const body = { companyId: config.companyIds[0], userId: "user", subject: "sub", groupId: "KDL" };
const identity = { companyId: config.companyIds[0], userId: "user", subject: "sub" };

describe("Nextcloud sync route", () => {
  it("allows read-only preview without enabling writes or providing a token", () => {
    const env = {
      PAPERCLIP_NEXTCLOUD_PREVIEW_ENABLED: "true",
      PAPERCLIP_NEXTCLOUD_SYNC_ENABLED: "false",
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: config.issuer,
      PAPERCLIP_NEXTCLOUD_SYNC_COMPANY_IDS: config.companyIds[0],
      PAPERCLIP_NEXTCLOUD_SYNC_GROUPS: JSON.stringify(config.groups),
      PAPERCLIP_NEXTCLOUD_READER_MODE: "scoped",
      PAPERCLIP_NEXTCLOUD_READER_URL: config.issuer,
      PAPERCLIP_NEXTCLOUD_READER_USER: "reader",
      PAPERCLIP_NEXTCLOUD_READER_PASSWORD: "test",
    };
    expect(nextcloudPreviewConfig(env)).toMatchObject({ token: "", groups: config.groups });
    expect(nextcloudSyncConfig(env)).toBeNull();
    expect(() => nextcloudPreviewConfig({ ...env, PAPERCLIP_NEXTCLOUD_READER_PASSWORD: "" })).toThrow();
    expect(nextcloudPreviewConfig({ ...env, PAPERCLIP_NEXTCLOUD_PREVIEW_ENABLED: "false" })).toBeNull();
  });
  it("fails closed on incomplete configuration", () => {
    expect(nextcloudSyncConfig({})).toBeNull();
    expect(() => nextcloudSyncConfig({ PAPERCLIP_NEXTCLOUD_SYNC_ENABLED: "true" })).toThrow();
    expect(() => nextcloudSyncConfig({ PAPERCLIP_NEXTCLOUD_SYNC_ENABLED: "true", PAPERCLIP_NEXTCLOUD_SYNC_TOKEN: config.token,
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: config.issuer, PAPERCLIP_NEXTCLOUD_SYNC_COMPANY_IDS: "not-a-uuid" })).toThrow();
    expect(() => nextcloudSyncConfig({ PAPERCLIP_NEXTCLOUD_SYNC_ENABLED: "true", PAPERCLIP_NEXTCLOUD_SYNC_TOKEN: config.token,
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: config.issuer, PAPERCLIP_NEXTCLOUD_SYNC_COMPANY_IDS: config.companyIds[0] })).toThrow();
    expect(nextcloudSyncConfig({ PAPERCLIP_NEXTCLOUD_SYNC_ENABLED: "true", PAPERCLIP_NEXTCLOUD_SYNC_TOKEN: config.token,
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: config.issuer, PAPERCLIP_NEXTCLOUD_SYNC_COMPANY_IDS: config.companyIds[0],
      PAPERCLIP_NEXTCLOUD_READER_MODE: "scoped",
      PAPERCLIP_NEXTCLOUD_READER_URL: config.issuer, PAPERCLIP_NEXTCLOUD_READER_USER: "reader",
      PAPERCLIP_NEXTCLOUD_READER_PASSWORD: "test", PAPERCLIP_NEXTCLOUD_SYNC_GROUPS: JSON.stringify(config.groups) }))
      .toMatchObject({ groups: config.groups, reader: { username: "reader" } });
    expect(parseNextcloudSyncConfig({ PAPERCLIP_NEXTCLOUD_SYNC_ENABLED: "true", PAPERCLIP_NEXTCLOUD_SYNC_TOKEN: config.token,
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: config.issuer, PAPERCLIP_NEXTCLOUD_SYNC_COMPANY_IDS: config.companyIds[0] })).toEqual({ token: config.token, issuer: config.issuer, companyIds: config.companyIds });
  });
  it("is disabled without configuration and rejects wrong credentials", async () => {
    const reconcile = vi.fn();
    const disabled = express().use(express.json()).use(nextcloudSyncRoutes(null, reconcile));
    expect((await request(disabled).post("/internal/nextcloud/access").send(body)).status).toBe(404);
    const app = express().use(express.json()).use(nextcloudSyncRoutes(config, reconcile,
      async (_config, uid) => ({ uid, enabled: true, groups: ["paperclip-access", "KDL"] })));
    expect((await request(app).post("/internal/nextcloud/access").send(body)).status).toBe(401);
    expect((await request(app).post("/internal/nextcloud/access").set("Authorization", "Bearer wrong").send(body)).status).toBe(401);
    expect(reconcile).not.toHaveBeenCalled();
  });

  it("limits companies and rejects injected roles or issuer", async () => {
    const reconcile = vi.fn(async (_input, verify: () => Promise<boolean>) => {
      expect(await verify()).toBe(true);
      return "create_viewer";
    });
    const app = express().use(express.json()).use(nextcloudSyncRoutes(config, reconcile,
      async (_config, uid) => ({ uid, enabled: true, groups: ["paperclip-access", "KDL"] })));
    const post = (payload: object) => request(app).post("/internal/nextcloud/access").set("Authorization", `Bearer ${config.token}`).send(payload);
    expect((await post({ ...body, companyId: "22222222-2222-4222-8222-222222222222" })).status).toBe(403);
    expect((await post({ ...body, groupId: "other" })).status).toBe(409);
    expect((await post({ ...body, role: "admin" })).status).toBe(400);
    expect((await post({ ...body, desired: true })).status).toBe(400);
    expect((await post({ ...body, issuer: "https://evil.test" })).status).toBe(400);
    expect((await post(body)).status).toBe(200);
    expect(reconcile).toHaveBeenCalledWith({ ...identity, issuer: config.issuer, desired: false }, expect.any(Function));
  });

  it("derives revocation from Nextcloud and fails closed if the source fails", async () => {
    const reconcile = vi.fn(async (_input, verify: () => Promise<boolean>) => {
      expect(await verify()).toBe(false);
      return "preserve";
    });
    const app = express().use(express.json()).use(nextcloudSyncRoutes(config, reconcile,
      async (_config, uid) => ({ uid, enabled: false, groups: [] })));
    expect((await request(app).post("/internal/nextcloud/access").set("Authorization", `Bearer ${config.token}`).send(body)).status).toBe(200);
    expect(reconcile).toHaveBeenCalledWith({ ...identity, issuer: config.issuer, desired: false }, expect.any(Function));
    const failingReconcile = vi.fn(async (_input, verify: () => Promise<boolean>) => {
      await verify();
      return "unexpected";
    });
    const failing = express().use(express.json()).use(nextcloudSyncRoutes(config, failingReconcile, async () => { throw new Error("unavailable"); }));
    expect((await request(failing).post("/internal/nextcloud/access").set("Authorization", `Bearer ${config.token}`).send(body)).status).toBe(500);
    await expect(failingReconcile.mock.results[0]!.value).rejects.toThrow("unavailable");
  });
});
