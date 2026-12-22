import { describe, expect, it } from "vitest";
import { planNextcloudAccess } from "../services/nextcloud-access-plan.js";

const input = {
  complete: true,
  mapping: [{ groupId: "KDL", companyId: "company-kdl" }, { groupId: "Beezzonline", companyId: "company-b" }],
  users: [{ subject: "nc-1", userId: "pc-1", enabled: true, groups: ["paperclip-access", "KDL"] }],
  memberships: [] as Array<{ userId: string; companyId: string; role: string; source: "nextcloud" | "manual" }>,
};

describe("Nextcloud access plan", () => {
  it("proposes viewer access only for eligible linked users", () => {
    expect(planNextcloudAccess(input)).toEqual([
      { action: "add", userId: "pc-1", companyId: "company-kdl", role: "viewer" },
    ]);
    expect(planNextcloudAccess({ ...input, users: [{ ...input.users[0]!, userId: null }] })).toEqual([]);
  });

  it("removes only managed viewer access when eligibility is lost", () => {
    const memberships = [
      { userId: "pc-1", companyId: "company-kdl", role: "viewer", source: "nextcloud" as const },
      { userId: "pc-1", companyId: "company-b", role: "operator", source: "manual" as const },
    ];
    expect(planNextcloudAccess({ ...input, memberships, users: [{ ...input.users[0]!, enabled: false }] })).toEqual([
      { action: "remove", userId: "pc-1", companyId: "company-kdl", role: "viewer" },
    ]);
  });

  it("preserves manual and elevated memberships and is idempotent", () => {
    const membership = { userId: "pc-1", companyId: "company-kdl", role: "viewer", source: "nextcloud" as const };
    expect(planNextcloudAccess({ ...input, memberships: [membership] })).toEqual([]);
    expect(planNextcloudAccess({ ...input, memberships: [{ ...membership, source: "manual" }] })).toEqual([]);
    expect(planNextcloudAccess({ ...input, users: [{ ...input.users[0]!, enabled: false }],
      memberships: [{ ...membership, role: "admin" }] })).toEqual([]);
  });

  it("rejects incomplete snapshots instead of planning removals", () => {
    expect(() => planNextcloudAccess({ ...input, complete: false })).toThrow();
  });

  it("rejects missing managed identities instead of treating absence as revocation", () => {
    expect(() => planNextcloudAccess({ ...input, users: [], memberships: [
      { userId: "pc-1", companyId: "company-kdl", role: "viewer", source: "nextcloud" },
    ] })).toThrow();
  });

  it("rejects ambiguous identity links and duplicate company mappings", () => {
    expect(() => planNextcloudAccess({ ...input, users: [...input.users, { ...input.users[0]!, subject: "nc-2" }] })).toThrow();
    expect(() => planNextcloudAccess({ ...input, mapping: [...input.mapping, { groupId: "Other", companyId: "company-kdl" }] })).toThrow();
  });
});
