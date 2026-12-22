import { createHash } from "node:crypto";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function fingerprintNextcloudAccess(
  member: { id: string; companyId: string; principalId: string; membershipRole: string | null; status: string; updatedAt: Date },
  grants: Array<{ permissionKey: string; scope: unknown; updatedAt?: Date }>,
) {
  const entries = grants.map(grant => canonical({ permissionKey: grant.permissionKey, scope: grant.scope,
    updatedAt: grant.updatedAt?.toISOString() ?? null })).sort();
  return createHash("sha256").update(canonical({ ...member, updatedAt: member.updatedAt.toISOString(), grants: entries })).digest("hex");
}
