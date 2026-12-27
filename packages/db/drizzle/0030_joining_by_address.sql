CREATE TABLE "org_left" (
	"org_id" text NOT NULL,
	"user_id" text NOT NULL,
	"left_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_left_org_id_user_id_pk" PRIMARY KEY("org_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "org_sso_domains" ADD COLUMN "joinable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "org_left" ADD CONSTRAINT "org_left_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_left" ADD CONSTRAINT "org_left_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Whoever the audit log says has left already.
INSERT INTO "org_left" ("org_id", "user_id", "left_at")
SELECT "e"."org_id", "e"."target_id", max("e"."created_at")
FROM "audit_events" "e"
JOIN "user" "u" ON "u"."id" = "e"."target_id"
WHERE "e"."action" IN ('org.member.remove', 'org.member.leave') AND "e"."org_id" IS NOT NULL
GROUP BY "e"."org_id", "e"."target_id";
