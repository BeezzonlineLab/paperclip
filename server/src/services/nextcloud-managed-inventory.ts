import { and, eq, inArray } from "drizzle-orm";
import { authAccounts, companyMemberships, instanceUserRoles, nextcloudManagedAccess, type Db } from "@paperclipai/db";

export async function readNextcloudInstanceAdmins(db: Pick<Db, "select">, userIds: string[]) {
  if (!userIds.length) return [];
  return db.select({ id: instanceUserRoles.userId }).from(instanceUserRoles)
    .where(and(inArray(instanceUserRoles.userId, userIds), eq(instanceUserRoles.role, "instance_admin")))
    .then(rows => rows.map(row => row.id));
}

// Receipts remain discoverable even when the OIDC account has been unlinked.
export async function readManagedNextcloudIdentities(db: Pick<Db, "select">, issuer: string, companyIds: string[]) {
  if (!companyIds.length) return [];
  return db.select({ companyId: companyMemberships.companyId, userId: companyMemberships.principalId,
    subject: nextcloudManagedAccess.subject }).from(nextcloudManagedAccess)
    .innerJoin(companyMemberships, eq(nextcloudManagedAccess.membershipId, companyMemberships.id))
    .where(and(eq(nextcloudManagedAccess.issuer, issuer), eq(companyMemberships.principalType, "user"),
      inArray(companyMemberships.companyId, companyIds)));
}

// Only revoke when the authoritative OIDC link is absent. A caller's
// inventory may be stale, so its omissions cannot authorize revocation.
export async function reconcileOrphanedNextcloudAccess(
  db: Pick<Db, "select">, issuer: string, companyIds: string[],
  reconcile: (input: { companyId: string; userId: string; issuer: string; subject: string; desired: boolean; requireUnlinked?: boolean },
    verify: () => Promise<boolean>) => Promise<string>,
) {
  const receipts = await readManagedNextcloudIdentities(db, issuer, companyIds);
  const links = await db.select({ userId: authAccounts.userId, subject: authAccounts.accountId }).from(authAccounts)
    .where(and(eq(authAccounts.providerId, "nextcloud"), eq(authAccounts.issuer, issuer)));
  const results: string[] = [];
  for (const receipt of receipts) {
    const linked = links.some(link => link.userId === receipt.userId && link.subject === receipt.subject);
    if (linked) continue;
    try {
      results.push(await reconcile({ ...receipt, issuer, desired: false, requireUnlinked: true }, async () => false));
    } catch {
      results.push("conflict");
    }
  }
  return results;
}
