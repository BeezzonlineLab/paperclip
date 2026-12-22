import { describe, expect, it } from "vitest";
import { fingerprintNextcloudAccess } from "../services/nextcloud-access-fingerprint.js";

const membership = { id: "m", companyId: "c", principalId: "u", membershipRole: "viewer", status: "active", updatedAt: new Date("2026-01-01") };
const grants = [{ permissionKey: "commentary:view", scope: null }, { permissionKey: "other", scope: { a: 1 } }];

describe("Nextcloud access fingerprint", () => {
  it("is stable across grant ordering but changes with membership or grants", () => {
    const revision = fingerprintNextcloudAccess(membership, grants);
    expect(fingerprintNextcloudAccess(membership, [...grants].reverse())).toBe(revision);
    expect(fingerprintNextcloudAccess({ ...membership, membershipRole: "admin" }, grants)).not.toBe(revision);
    expect(fingerprintNextcloudAccess(membership, grants.slice(0, 1))).not.toBe(revision);
    expect(fingerprintNextcloudAccess(membership, [grants[0]!, { ...grants[1]!, scope: { a: 2 } }])).not.toBe(revision);
  });
});
