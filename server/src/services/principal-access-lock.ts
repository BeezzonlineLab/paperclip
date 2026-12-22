import { sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";

type AccessTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function lockPrincipalAccess(tx: AccessTx, principalType: string, principalId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["principal-access", principalType, principalId])}, 0))`);
}
