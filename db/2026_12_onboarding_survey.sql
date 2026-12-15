-- Onboarding survey: what a new user said they want from the app. Apply once
-- to the production database (Supabase SQL editor, the Supabase MCP
-- apply_migration tool, or `npm run db:push`).
--
-- Safe / additive: the column is nullable, so existing rows and every current
-- query keep working unchanged. Null means the survey was never shown (users
-- from before it). The shape is SurveyAnswers in src/lib/onboarding.ts:
--   { "goals": ["personal","groups","emis"],
--     "sharing": ["flatmates","partner","family","trips","none"],
--     "categories": ["Groceries", ...],
--     "skipped": false, "at": "2026-12-15T10:00:00.000Z" }
-- Every list may be empty: each step can be skipped, and "skipped": true
-- marks a survey skipped as a whole.

ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS onboarding_survey jsonb;
