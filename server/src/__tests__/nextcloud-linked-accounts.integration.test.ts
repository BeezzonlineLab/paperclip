import { describe, expect, it } from "vitest";
import { authAccounts, authUsers, companies, companyMemberships, createDb, getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "@paperclipai/db";
import { readNextcloudAccounts } from "../services/nextcloud-linked-accounts.js";
import { readPreviewMemberships } from "../services/nextcloud-preview-memberships.js";
import { readNextcloudReceipt, recordNextcloudReceipt, deleteNextcloudReceipt } from "../services/nextcloud-access-receipts.js";
import { accessService } from "../services/access.js";
import { ensureHumanRoleDefaultGrants } from "../services/principal-access-compatibility.js";
import { reconcileOrphanedNextcloudAccess } from "../services/nextcloud-managed-inventory.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("Nextcloud linked account inventory", () => {
  it("returns only identifiers for the configured provider and issuer", async () => {
    const temporary = await startEmbeddedPostgresTestDatabase("paperclip-nextcloud-links-");
    try {
      const db = createDb(temporary.connectionString);
      const now = new Date();
      await db.insert(authUsers).values({ id: "pc-user", name: "Test", email: "test@example.test", createdAt: now, updatedAt: now });
      await db.insert(authAccounts).values([
        { id: "a", issuer: "https://nc.test", providerId: "nextcloud", accountId: "subject", userId: "pc-user", createdAt: now, updatedAt: now },
        { id: "b", issuer: "https://other.test", providerId: "other", accountId: "subject", userId: "pc-user", createdAt: now, updatedAt: now },
      ]);
      expect(await readNextcloudAccounts(db, "https://nc.test")).toEqual([
        { issuer: "https://nc.test", providerId: "nextcloud", accountId: "subject", userId: "pc-user" },
      ]);
      const company = await db.insert(companies).values({ name: "KDL", issuePrefix: "KDL" }).returning().then(rows => rows[0]!);
      const membership = await db.insert(companyMemberships).values({ companyId: company.id, principalType: "user", principalId: "pc-user", status: "active", membershipRole: "operator" }).returning().then(rows => rows[0]!);
      expect(await readPreviewMemberships(db, [company.id], ["pc-user"], "https://nc.test")).toEqual([
        { companyId: company.id, userId: "pc-user", role: "operator", source: "manual", status: "active" },
      ]);
      expect(await readPreviewMemberships(db, [], ["pc-user"], "https://nc.test")).toEqual([]);
      const receipt = { membershipId: membership.id, issuer: "https://nc.test", subject: "subject", revision: "revision" };
      await db.transaction(async tx => {
        expect(await readNextcloudReceipt(tx, membership.id)).toBeNull();
        await recordNextcloudReceipt(tx, receipt);
        expect(await readNextcloudReceipt(tx, membership.id)).toEqual(receipt);
      });
      await expect(db.transaction(tx => recordNextcloudReceipt(tx, receipt))).rejects.toThrow();
      await db.transaction(async tx => {
        await deleteNextcloudReceipt(tx, membership.id);
        expect(await readNextcloudReceipt(tx, membership.id)).toBeNull();
      });
      const access = accessService(db);
      const request = { companyId: company.id, userId: "pc-user", issuer: "https://nc.test", subject: "subject", desired: true };
      expect(await access.reconcileNextcloudViewer(request, async () => true)).toBe("preserve");
      const second = await db.insert(companies).values({ name: "Other", issuePrefix: "OTH" }).returning().then(rows => rows[0]!);
      const managed = { ...request, companyId: second.id };
      await expect(access.reconcileNextcloudViewer({ ...managed, subject: "wrong" }, async () => true)).rejects.toThrow();
      expect(await access.reconcileNextcloudViewer(managed, async () => true)).toBe("create_viewer");
      expect(await readPreviewMemberships(db, [second.id], ["pc-user"], "https://nc.test")).toEqual([
        { companyId: second.id, userId: "pc-user", role: "viewer", status: "active", source: "nextcloud", subject: "subject" },
      ]);
      expect(await ensureHumanRoleDefaultGrants(db, {
        companyId: second.id, principalId: "pc-user", membershipRole: "viewer", grantedByUserId: null,
      })).toBe(0);
      expect(await access.reconcileNextcloudViewer(managed, async () => true)).toBe("preserve");
      expect(await access.reconcileNextcloudViewer(managed, async () => false)).toBe("remove_managed");
      expect(await access.getMembership(second.id, "user", "pc-user")).toMatchObject({ status: "suspended" });
      expect(await access.reconcileNextcloudViewer(managed, async () => true)).toBe("restore_managed");
      expect(await access.getMembership(second.id, "user", "pc-user")).toMatchObject({ status: "active", membershipRole: "viewer" });
      const third = await db.insert(companies).values({ name: "Third", issuePrefix: "THD" }).returning().then(rows => rows[0]!);
      const changed = { ...request, companyId: third.id };
      await access.reconcileNextcloudViewer(changed, async () => true);
      const changedMember = await access.getMembership(third.id, "user", "pc-user");
      await access.updateMember(third.id, changedMember!.id, { membershipRole: "operator" });
      await expect(access.reconcileNextcloudViewer(changed, async () => false)).rejects.toThrow();
      expect(await access.getMembership(third.id, "user", "pc-user")).toMatchObject({ status: "active", membershipRole: "operator" });
      const fourth = await db.insert(companies).values({ name: "Fourth", issuePrefix: "FTH" }).returning().then(rows => rows[0]!);
      const extra = { ...request, companyId: fourth.id };
      await access.reconcileNextcloudViewer(extra, async () => true);
      const extraMember = await access.getMembership(fourth.id, "user", "pc-user");
      await access.setMemberPermissions(fourth.id, extraMember!.id, [{ permissionKey: "tasks:assign" }], "pc-user");
      await expect(access.reconcileNextcloudViewer(extra, async () => false)).rejects.toThrow();
      expect(await access.getMembership(fourth.id, "user", "pc-user")).toMatchObject({ status: "active" });
      const fifth = await db.insert(companies).values({ name: "Fifth", issuePrefix: "FIF" }).returning().then(rows => rows[0]!);
      const concurrent = { ...request, companyId: fifth.id };
      const results = await Promise.allSettled([access.reconcileNextcloudViewer(concurrent, async () => true), access.reconcileNextcloudViewer(concurrent, async () => true)]);
      expect(results.filter(result => result.status === "fulfilled" && result.value === "create_viewer")).toHaveLength(1);
      expect(await access.reconcileNextcloudViewer(concurrent, async () => true)).toBe("preserve");
      let entered!: () => void;
      let release!: () => void;
      const verifying = new Promise<void>(resolve => { entered = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const sync = access.reconcileNextcloudViewer(concurrent, async () => {
        entered();
        await gate;
        return false;
      });
      await verifying;
      const manual = access.setMembershipAndGrants(fifth.id, "user", "pc-user", "operator", [], "pc-user");
      await manual;
      release();
      await expect(sync).rejects.toThrow();
      await expect(access.reconcileNextcloudViewer(concurrent, async () => true)).rejects.toThrow();
      expect(await access.getMembership(fifth.id, "user", "pc-user")).toMatchObject({ status: "active", membershipRole: "operator" });
      const raceCompany = await db.insert(companies).values({ name: "Race", issuePrefix: "RAC" }).returning().then(rows => rows[0]!);
      const race = { ...request, companyId: raceCompany.id };
      let raceEntered!: () => void;
      let raceRelease!: () => void;
      const raceStarted = new Promise<void>(resolve => { raceEntered = resolve; });
      const raceGate = new Promise<void>(resolve => { raceRelease = resolve; });
      const older = access.reconcileNextcloudViewer(race, async () => { raceEntered(); await raceGate; return true; });
      const olderResult = expect(older).rejects.toThrow();
      await raceStarted;
      expect(await access.reconcileNextcloudViewer(race, async () => false)).toBe("preserve");
      raceRelease();
      await olderResult;
      expect(await access.getMembership(raceCompany.id, "user", "pc-user")).toBeNull();
      const sixth = await db.insert(companies).values({ name: "Sixth", issuePrefix: "SIX" }).returning().then(rows => rows[0]!);
      const unlinked = { ...request, companyId: sixth.id };
      await access.reconcileNextcloudViewer(unlinked, async () => true);
      const { eq } = await import("drizzle-orm");
      await db.delete(authAccounts).where(eq(authAccounts.id, "a"));
      expect(await reconcileOrphanedNextcloudAccess(db, request.issuer, [sixth.id], access.reconcileNextcloudViewer)).toEqual(["remove_managed"]);
      await expect(access.reconcileNextcloudViewer(unlinked, async () => true)).resolves.toBe("preserve");
      await expect(access.reconcileNextcloudViewer({ ...unlinked, companyId: company.id }, async () => false)).rejects.toThrow();
      await expect(db.delete(authUsers).where(eq(authUsers.id, "pc-user"))).rejects.toThrow();
      await expect(access.cleanupSuspendedNextcloudAccess(sixth.id, "pc-user", "https://other.test", "operator")).rejects.toThrow();
      await access.cleanupSuspendedNextcloudAccess(sixth.id, "pc-user", request.issuer, "operator");
      expect(await access.getMembership(sixth.id, "user", "pc-user")).toBeNull();
      await expect(access.cleanupSuspendedNextcloudAccess(company.id, "pc-user", request.issuer, "operator")).rejects.toThrow();
    } finally {
      await temporary.cleanup();
    }
  }, 60000);
});
