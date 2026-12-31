-- Any made public before this was refused.
UPDATE "rooms" SET "visibility" = 'private' WHERE "kind" = 'interview' AND "visibility" = 'public';--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_interview_private" CHECK ("rooms"."kind" <> 'interview' or "rooms"."visibility" = 'private');
