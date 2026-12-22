CREATE TABLE "nextcloud_managed_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"membership_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"revision" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextcloud_sync_generations" (
	"company_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"generation" bigint NOT NULL,
	CONSTRAINT "nextcloud_sync_generations_company_id_user_id_pk" PRIMARY KEY("company_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "nextcloud_managed_access" ADD CONSTRAINT "nextcloud_managed_access_membership_id_company_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."company_memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextcloud_sync_generations" ADD CONSTRAINT "nextcloud_sync_generations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextcloud_sync_generations" ADD CONSTRAINT "nextcloud_sync_generations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "nextcloud_managed_access_membership_unique" ON "nextcloud_managed_access" USING btree ("membership_id");
--> statement-breakpoint
CREATE FUNCTION prevent_nextcloud_managed_user_deletion() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM company_memberships m
    JOIN nextcloud_managed_access r ON r.membership_id = m.id
    WHERE m.principal_type = 'user' AND m.principal_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Managed Nextcloud access must be reviewed and cleaned before deleting this user';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER nextcloud_managed_user_deletion_guard
BEFORE DELETE ON "user" FOR EACH ROW EXECUTE FUNCTION prevent_nextcloud_managed_user_deletion();
--> statement-breakpoint
CREATE FUNCTION lock_nextcloud_account_write() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.provider_id = 'nextcloud' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nextcloud-account:' || OLD.user_id, 0));
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.provider_id = 'nextcloud' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nextcloud-account:' || NEW.user_id, 0));
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER nextcloud_account_write_lock
BEFORE INSERT OR UPDATE OR DELETE ON account FOR EACH ROW EXECUTE FUNCTION lock_nextcloud_account_write();
--> statement-breakpoint
CREATE FUNCTION lock_nextcloud_admin_write() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nextcloud-admin:' || OLD.user_id, 0));
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nextcloud-admin:' || NEW.user_id, 0));
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER nextcloud_admin_write_lock
BEFORE INSERT OR UPDATE OR DELETE ON instance_user_roles FOR EACH ROW EXECUTE FUNCTION lock_nextcloud_admin_write();
