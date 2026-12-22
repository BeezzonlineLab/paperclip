import { pgTable, uuid, text, timestamp, uniqueIndex, bigint, primaryKey } from "drizzle-orm/pg-core";
import { companyMemberships } from "./company_memberships.js";
import { authUsers } from "./auth.js";
import { companies } from "./companies.js";

export const nextcloudSyncGenerations = pgTable("nextcloud_sync_generations", {
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  generation: bigint("generation", { mode: "bigint" }).notNull(),
}, table => ({ pk: primaryKey({ columns: [table.companyId, table.userId] }) }));

export const nextcloudManagedAccess = pgTable("nextcloud_managed_access", {
  id: uuid("id").primaryKey().defaultRandom(),
  membershipId: uuid("membership_id").notNull().references(() => companyMemberships.id, { onDelete: "cascade" }),
  issuer: text("issuer").notNull(),
  subject: text("subject").notNull(),
  revision: text("revision").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  membershipUnique: uniqueIndex("nextcloud_managed_access_membership_unique").on(table.membershipId),
}));
