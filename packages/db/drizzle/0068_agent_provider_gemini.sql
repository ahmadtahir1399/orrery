-- Adds Google Gemini (OpenAI-compatible endpoint, free tier) as an agent model
-- provider. ADD VALUE IF NOT EXISTS keeps the migration idempotent.
ALTER TYPE "agent_provider" ADD VALUE IF NOT EXISTS 'gemini';
