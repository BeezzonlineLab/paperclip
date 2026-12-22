import { eq } from "drizzle-orm";
import { nextcloudManagedAccess, type Db } from "@paperclipai/db";

type AccessTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Call only inside the same transaction that locks and changes the membership.
export async function readNextcloudReceipt(tx: AccessTransaction, membershipId: string) {
  return tx.select({ membershipId: nextcloudManagedAccess.membershipId,
    issuer: nextcloudManagedAccess.issuer, subject: nextcloudManagedAccess.subject,
    revision: nextcloudManagedAccess.revision,
  }).from(nextcloudManagedAccess).where(eq(nextcloudManagedAccess.membershipId, membershipId))
    .for("update").then(rows => rows[0] ?? null);
}

export async function recordNextcloudReceipt(tx: AccessTransaction, receipt: {
  membershipId: string; issuer: string; subject: string; revision: string;
}) {
  if (!receipt.membershipId || !receipt.issuer || !receipt.subject || !receipt.revision) {
    throw new Error("Incomplete Nextcloud access receipt");
  }
  // Never adopt or overwrite an existing receipt.
  await tx.insert(nextcloudManagedAccess).values(receipt);
}

export async function deleteNextcloudReceipt(tx: AccessTransaction, membershipId: string) {
  await tx.delete(nextcloudManagedAccess).where(eq(nextcloudManagedAccess.membershipId, membershipId));
}

export async function updateNextcloudReceiptRevision(tx: AccessTransaction, membershipId: string, revision: string) {
  await tx.update(nextcloudManagedAccess).set({ revision }).where(eq(nextcloudManagedAccess.membershipId, membershipId));
}
