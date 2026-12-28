ALTER TABLE "webhooks" ADD COLUMN "format" text DEFAULT 'codechatter' NOT NULL;--> statement-breakpoint
ALTER TABLE "webhooks" ADD COLUMN "header_name" text;--> statement-breakpoint
ALTER TABLE "webhooks" ADD COLUMN "header_sealed" text;