CREATE TABLE "page_addresses" (
	"room_id" text NOT NULL,
	"page_id" text NOT NULL,
	"space" text NOT NULL,
	"name" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_addresses_room_id_page_id_pk" PRIMARY KEY("room_id","page_id")
);
--> statement-breakpoint
ALTER TABLE "page_addresses" ADD CONSTRAINT "page_addresses_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_addresses" ADD CONSTRAINT "page_addresses_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "page_addresses_space_name_index" ON "page_addresses" USING btree ("space","name");