ALTER TABLE "agent_plan_outcomes" ADD COLUMN IF NOT EXISTS "source" text NOT NULL DEFAULT 'chat';
ALTER TABLE "agent_plan_outcomes" ADD COLUMN IF NOT EXISTS "blocked" text;
