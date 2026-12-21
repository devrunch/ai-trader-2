ALTER TABLE "paper_orders" ADD COLUMN IF NOT EXISTS "trail_by" double precision;
ALTER TABLE "paper_orders" ADD COLUMN IF NOT EXISTS "trailed_through" timestamp with time zone;
