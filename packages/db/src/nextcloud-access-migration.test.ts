import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./test-embedded-postgres.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("Nextcloud access migration", () => {
  it("replays the guard and generation schema on isolated PostgreSQL", async () => {
    const database = await startEmbeddedPostgresTestDatabase("paperclip-nextcloud-migration-");
    const sql = postgres(database.connectionString, { max: 1 });
    try {
      await sql`DROP TRIGGER nextcloud_managed_user_deletion_guard ON "user"`;
      await sql`DROP FUNCTION prevent_nextcloud_managed_user_deletion()`;
      await sql`DROP TRIGGER nextcloud_account_write_lock ON account`;
      await sql`DROP FUNCTION lock_nextcloud_account_write()`;
      await sql`DROP TRIGGER nextcloud_admin_write_lock ON instance_user_roles`;
      await sql`DROP FUNCTION lock_nextcloud_admin_write()`;
      const migration = await readFile(new URL("./migrations/0375_adorable_mentallo.sql", import.meta.url), "utf8");
      const guards = migration.slice(migration.indexOf("CREATE FUNCTION prevent_nextcloud"));
      for (const statement of guards.split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean)) {
        await sql.unsafe(statement);
      }
      const [trigger] = await sql`SELECT tgname FROM pg_trigger WHERE tgname = 'nextcloud_managed_user_deletion_guard'`;
      expect(trigger?.tgname).toBe("nextcloud_managed_user_deletion_guard");
      const [table] = await sql`SELECT to_regclass('public.nextcloud_sync_generations')::text AS name`;
      expect(table?.name).toBe("nextcloud_sync_generations");
    } finally {
      await sql.end();
      await database.cleanup();
    }
  }, 60000);
});
