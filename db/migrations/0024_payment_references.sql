CREATE TABLE "payment_references" (
	"ref" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_references" ADD CONSTRAINT "payment_references_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_references_business_idx" ON "payment_references" USING btree ("business_id","environment");