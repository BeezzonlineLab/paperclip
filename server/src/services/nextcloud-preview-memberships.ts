import { and, eq, inArray } from "drizzle-orm";
import { companyMemberships, nextcloudManagedAccess, principalPermissionGrants, instanceUserRoles, type Db } from "@paperclipai/db";
import type { NextcloudAccessSnapshot } from "./nextcloud-access-plan.js";
import { fingerprintNextcloudAccess } from "./nextcloud-access-fingerprint.js";
import { grantsForHumanRole } from "./company-member-roles.js";

export async function readPreviewMemberships(
  db: Pick<Db, "select">,
  companyIds: string[],
  userIds: string[],
  issuer: string,
): Promise<NextcloudAccessSnapshot["memberships"]> {
  if (!companyIds.length || !userIds.length) return [];
  const rows = await db.select({ member: companyMemberships, receipt: nextcloudManagedAccess })
    .from(companyMemberships).leftJoin(nextcloudManagedAccess, eq(nextcloudManagedAccess.membershipId, companyMemberships.id)).where(and(
    eq(companyMemberships.principalType, "user"),
    inArray(companyMemberships.companyId, companyIds),
    inArray(companyMemberships.principalId, userIds),
  ));
  const grants = await db.select().from(principalPermissionGrants).where(and(
    eq(principalPermissionGrants.principalType, "user"), inArray(principalPermissionGrants.companyId, companyIds),
    inArray(principalPermissionGrants.principalId, userIds),
  ));
  const admins = await db.select({ userId: instanceUserRoles.userId }).from(instanceUserRoles)
    .where(and(inArray(instanceUserRoles.userId, userIds), eq(instanceUserRoles.role, "instance_admin")));
  const defaults = grantsForHumanRole("viewer");
  return rows.map(({ member, receipt }) => {
    const current = grants.filter(g => g.companyId === member.companyId && g.principalId === member.principalId);
    const valid = receipt && receipt.issuer === issuer &&
      !admins.some(admin => admin.userId === member.principalId) &&
      member.membershipRole === "viewer" && ["active", "suspended"].includes(member.status) &&
      current.length === defaults.length && current.every(g => g.scope === null && defaults.some(d => d.permissionKey === g.permissionKey)) &&
      receipt.revision === fingerprintNextcloudAccess(member, current);
    return {
      companyId: member.companyId, userId: member.principalId,
      role: member.membershipRole ?? "unknown", status: member.status,
      ...(valid ? { subject: receipt!.subject } : {}),
      source: valid ? "nextcloud" as const : "manual" as const,
      ...(receipt && !valid ? { conflict: true } : {}),
    };
  });
}
