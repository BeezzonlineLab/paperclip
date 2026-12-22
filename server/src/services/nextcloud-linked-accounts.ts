import { and, eq } from "drizzle-orm";
import { authAccounts, type Db } from "@paperclipai/db";

export async function readNextcloudAccounts(db: Pick<Db, "select">, issuer: string) {
  if (!issuer) throw new Error("Missing Nextcloud issuer");
  return db.select({
    issuer: authAccounts.issuer,
    providerId: authAccounts.providerId,
    accountId: authAccounts.accountId,
    userId: authAccounts.userId,
  }).from(authAccounts).where(and(eq(authAccounts.providerId, "nextcloud"), eq(authAccounts.issuer, issuer)));
}
