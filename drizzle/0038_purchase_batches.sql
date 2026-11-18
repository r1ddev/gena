CREATE TABLE "purchase_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "additional_cost" numeric(16, 2) DEFAULT '0.00' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "batch_id" uuid REFERENCES "purchase_batches"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX "purchase_batches_user_idx" ON "purchase_batches" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "purchases_batch_idx" ON "purchases" USING btree ("user_id", "batch_id");
--> statement-breakpoint
CREATE TRIGGER "audit_purchase_batches" AFTER INSERT OR UPDATE OR DELETE ON "purchase_batches" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
