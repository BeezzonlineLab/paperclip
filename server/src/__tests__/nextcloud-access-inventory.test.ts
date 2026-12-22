import { describe, expect, it, vi } from "vitest";
import { previewLinkedNextcloudAccess } from "../services/nextcloud-access-inventory.js";

const config = { baseUrl: "https://nc.test", username: "reader", appPassword: "test" };
const input = {
  issuer: "https://nc.test",
  mapping: [{ groupId: "KDL", companyId: "kdl" }],
  bindings: [{ uid: "uid", subject: "uid" }],
};

describe("linked Nextcloud access inventory", () => {
  it("only previews linked accounts and preserves existing membership", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => Response.json({ ocs: { meta: { status: "ok", statuscode: 100 },
      data: String(url).includes("/cloud/user?") ? { id: "reader", groups: ["admin"] }
        : { id: "uid", enabled: true, groups: ["paperclip-access", "KDL"] } } }));
    const inventory = {
      managed: async () => [],
      instanceAdmins: async () => [],
      accounts: async () => [{ issuer: input.issuer, providerId: "nextcloud", accountId: "uid", userId: "pc" }],
      memberships: async () => [{ companyId: "kdl", userId: "pc", role: "operator", source: "manual" as const }],
    };
    expect(await previewLinkedNextcloudAccess(config, input, inventory, fetcher)).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not query Nextcloud for an unlinked binding", async () => {
    const fetcher = vi.fn();
    const inventory = { accounts: async () => [], managed: async () => [], instanceAdmins: async () => [], memberships: async () => [] };
    expect(await previewLinkedNextcloudAccess(config, input, inventory, fetcher)).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("plans revocation of managed access after unlink without a supplied binding", async () => {
    const inventory = {
      accounts: async () => [],
      instanceAdmins: async () => [],
      managed: async () => [{ companyId: "kdl", userId: "pc", subject: "uid" }],
      memberships: async () => [{ companyId: "kdl", userId: "pc", role: "viewer", status: "active", source: "nextcloud" as const, subject: "uid" }],
    };
    const fetcher = vi.fn();
    expect(await previewLinkedNextcloudAccess(config, { ...input, bindings: [] }, inventory, fetcher))
      .toEqual([{ action: "remove", companyId: "kdl", userId: "pc", role: "viewer" }]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never plans revocation for an instance admin", async () => {
    const inventory = {
      accounts: async () => [],
      instanceAdmins: async () => ["pc"],
      managed: async () => [{ companyId: "kdl", userId: "pc", subject: "uid" }],
      memberships: async () => [{ companyId: "kdl", userId: "pc", role: "viewer", status: "active", source: "nextcloud" as const }],
    };
    expect(await previewLinkedNextcloudAccess(config, { ...input, bindings: [] }, inventory)).toEqual([]);
  });

  it("rejects a reader configured for a different origin", async () => {
    const inventory = { accounts: async () => [], managed: async () => [], instanceAdmins: async () => [], memberships: async () => [] };
    await expect(previewLinkedNextcloudAccess({ ...config, baseUrl: "https://other.test" }, input, inventory)).rejects.toThrow();
  });
});
