import { describe, expect, it } from "vitest";
import { decideManagedAccess } from "../services/nextcloud-managed-access-policy.js";

const state = {
  companyId: "company", userId: "user", membershipId: "member", role: "viewer", status: "active",
  revision: "rev-1", grantsMatchViewerDefaults: true, instanceAdmin: false,
};
const managed = { membershipId: "member", revision: "rev-1", issuer: "https://nc.test", subject: "sub" };
const request = { companyId: "company", userId: "user", issuer: "https://nc.test", subject: "sub", desired: false };

describe("managed Nextcloud access policy", () => {
  it("creates only absent viewer memberships and removes only unchanged managed ones", () => {
    expect(decideManagedAccess({ ...request, desired: true }, null, null)).toBe("create_viewer");
    expect(decideManagedAccess(request, state, managed)).toBe("remove_managed");
    expect(decideManagedAccess(request, state, null)).toBe("preserve");
    expect(decideManagedAccess({ ...request, desired: true, instanceAdmin: true }, null, null)).toBe("conflict");
  });

  it("preserves manually changed roles, grants, status and protected users", () => {
    for (const changed of [{ role: "admin" }, { revision: "rev-2" }, { grantsMatchViewerDefaults: false },
      { status: "suspended", revision: "manual-change" }, { instanceAdmin: true }]) {
      expect(decideManagedAccess(request, { ...state, ...changed }, managed)).toBe("conflict");
    }
  });

  it("rejects mismatched identity and membership provenance", () => {
    expect(decideManagedAccess(request, state, { ...managed, subject: "other" })).toBe("conflict");
    expect(decideManagedAccess(request, state, { ...managed, membershipId: "other" })).toBe("conflict");
    expect(decideManagedAccess(request, { ...state, userId: "other" }, managed)).toBe("conflict");
  });
});
