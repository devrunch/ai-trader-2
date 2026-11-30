CREATE TABLE IF NOT EXISTS "agent_plan_outcomes" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "symbol" text NOT NULL,
  "interval" text NOT NULL,
  "side" text NOT NULL,
  "entry" double precision NOT NULL,
  "stop_loss" double precision NOT NULL,
  "target" double precision NOT NULL,
  "horizon" text NOT NULL,
  "confidence" double precision NOT NULL,
  "skill" text,
  "daily_trend" text,
  "hourly_trend" text,
  "against_trend" boolean,
  "stop_atr" double precision,
  "status" text NOT NULL DEFAULT 'pending',
  "entered_at" timestamp with time zone,
  "exited_at" timestamp with time zone,
  "exit_price" double precision,
  "r" double precision,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "agent_plan_outcomes_open" ON "agent_plan_outcomes" ("status", "created_at");
CREATE INDEX IF NOT EXISTS "agent_plan_outcomes_user" ON "agent_plan_outcomes" ("user_id", "created_at");
