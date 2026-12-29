CREATE TABLE IF NOT EXISTS "user_alerts" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "condition" jsonb NOT NULL,
  "frequency" text NOT NULL,
  "expiry" text NOT NULL,
  "note" text,
  "channels" jsonb NOT NULL,
  "state" text NOT NULL,
  "eval" jsonb NOT NULL DEFAULT '{}',
  "waiting" boolean NOT NULL DEFAULT false,
  "last_error" text,
  "fire_count" integer NOT NULL DEFAULT 0,
  "last_fired_at" timestamp with time zone,
  "last_checked_at" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deleted_at" timestamp with time zone,
  "source_task_id" uuid CONSTRAINT "user_alerts_source_task_id_unique" UNIQUE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_alerts_user" ON "user_alerts" ("user_id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_alerts_state" ON "user_alerts" ("state") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_alert_fires" (
  "id" uuid PRIMARY KEY NOT NULL,
  "alert_id" uuid NOT NULL REFERENCES "user_alerts"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "fire_key" text NOT NULL,
  "fired_at" timestamp with time zone NOT NULL,
  "title" text NOT NULL,
  "body" text,
  "symbol" text,
  "interval" text,
  "bar_time" bigint,
  "value" double precision,
  "caught_up" boolean NOT NULL DEFAULT false,
  "seen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_alert_fires_key" ON "user_alert_fires" ("alert_id", "fire_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_alert_fires_user_fired" ON "user_alert_fires" ("user_id", "fired_at" DESC);
--> statement-breakpoint
-- Existing price, indicator, news and event alerts move here; source_task_id keeps a rerun from copying twice.
INSERT INTO "user_alerts" ("id", "user_id", "condition", "frequency", "expiry", "note", "channels", "state", "expires_at", "created_at", "source_task_id", "eval", "last_checked_at")
SELECT gen_random_uuid(), "user_id",
  CASE "trigger"->>'kind'
    WHEN 'price' THEN jsonb_build_object('kind', 'price-cross', 'symbol', "trigger"->'symbol',
      'direction', CASE "trigger"->>'op' WHEN 'above' THEN 'up' ELSE 'down' END, 'level', "trigger"->'value')
    WHEN 'indicator' THEN jsonb_build_object('kind', 'indicator-value', 'symbol', "trigger"->'symbol', 'interval', "trigger"->'interval',
      'indicator', jsonb_build_object('id', "trigger"->'indicatorId', 'inputs', COALESCE("trigger"->'inputs', '{}'::jsonb)),
      'direction', CASE "trigger"->>'op' WHEN 'above' THEN 'up' ELSE 'down' END, 'value', "trigger"->'value')
      || CASE WHEN "trigger" ? 'plot' THEN jsonb_build_object('plot', "trigger"->'plot') ELSE '{}'::jsonb END
    WHEN 'event' THEN "trigger" - 'briefMinutes'
    ELSE "trigger"
  END,
  CASE WHEN "max_runs" > 1 THEN 'every-time' ELSE 'once' END,
  '30d', NULLIF("instruction", ''), '{"sound":true,"email":false}'::jsonb, "state", "expires_at", "created_at", "id",
  -- Reported news and event ids carry over, or a repeating alert would report them all again.
  CASE WHEN "trigger"->>'kind' IN ('news', 'event')
    THEN jsonb_build_object('seen', to_jsonb("seen"[greatest(cardinality("seen") - 199, 1):]))
    ELSE '{}'::jsonb
  END,
  -- The catch-up replay starts now: crossings since the task was made were the old watcher's to report.
  now()
FROM "agent_tasks"
WHERE "mode" = 'notify' AND "state" IN ('active', 'paused') AND "trigger"->>'kind' IN ('price', 'indicator', 'news', 'event')
ON CONFLICT ("source_task_id") DO NOTHING;
--> statement-breakpoint
UPDATE "agent_tasks" SET "state" = 'cancelled', "next_run_at" = NULL
WHERE "state" IN ('active', 'paused') AND "id" IN (SELECT "source_task_id" FROM "user_alerts" WHERE "source_task_id" IS NOT NULL);
