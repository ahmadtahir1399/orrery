/**
 * Orrey chat assistant — conversation + message persistence.
 *
 * Orrey is a natural-language front end over the *existing* issue/project
 * REST API: it has no bespoke write path of its own. These two tables only
 * hold conversational state (transcript + in-progress slot-filling) so a
 * user can resume a thread; every actual mutation Orrey performs is still
 * authorized, validated, and audited by the same code `/api/issues` and the
 * agent-policy guard already use for every other caller.
 *
 * Usage/cost accounting deliberately does NOT get a parallel table here —
 * Orrey shares the org-wide `org_token_budgets` ceiling in `ai-cost-guard.ts`
 * (tagged with `feature: 'orrey_chat'` in `llm_call_audit`) instead of
 * introducing a second, easier-to-desync budget mechanism.
 */

import { pgTable, text, timestamp, jsonb, index } from 'drizzle-orm/pg-core';
import { createId } from '@paralleldrive/cuid2';
import { organizations } from './organizations';
import { users } from './users';

/**
 * One row per chat thread. Conversations are private to the user who
 * started them — Orrey's shared *budget* is org-wide, but transcripts are
 * not; a teammate should not see another user's chat history.
 */
export const orreyConversations = pgTable(
  'orrey_conversations',
  {
    id: text('id')
      .$defaultFn(() => createId())
      .primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    title: text('title'),

    /**
     * Server-tracked slot-filling state for an action the model has started
     * collecting arguments for but has not yet executed, e.g.
     * `{ tool: 'create_issue', knownArgs: { title: '...' }, missingFields: ['projectId'] }`.
     * Cleared once the tool call actually runs (or the user abandons it).
     * This is deliberately structured server state, not something re-derived
     * from the raw transcript on every turn.
     */
    pendingAction: jsonb('pending_action'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    organizationIdx: index('orrey_conversations_organization_idx').on(table.organizationId),
    userIdx: index('orrey_conversations_user_idx').on(table.userId),
    userUpdatedIdx: index('orrey_conversations_user_updated_idx').on(
      table.userId,
      table.updatedAt
    ),
  })
);

/**
 * One row per turn (user message, assistant reply, or a tool-call record).
 * `role` is intentionally a free-form `text` column (not a pg enum) to match
 * the rest of this package's status/kind columns — `'user' | 'assistant' | 'tool'`
 * — kept out of the type system at the DB layer so adding a role never needs
 * a migration; the app-level type (`OrreyMessageRole`) is the source of truth.
 */
export const orreyMessages = pgTable(
  'orrey_messages',
  {
    id: text('id')
      .$defaultFn(() => createId())
      .primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => orreyConversations.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),

    // 'user' | 'assistant' | 'tool'
    role: text('role').notNull(),

    // The human-readable text of the turn. For `role: 'tool'` rows this is a
    // short machine-generated summary ("Created TN-142"), never raw API
    // payloads — see `toolCalls` for the structured record.
    content: text('content').notNull(),

    /**
     * Structured record of any tool call(s) made during this turn:
     * `Array<{ name, args, result: 'allowed'|'denied'|'approval_required', issueId?, error? }>`.
     * Never stores secrets or full request/response bodies — only enough to
     * render a result chip in the UI and to reconstruct what happened for
     * support/debugging. Full authorization decisions are already durably
     * audited by `createAuditLog`/`agent_approval_requests`; this is a UI
     * convenience copy, not the system of record.
     */
    toolCalls: jsonb('tool_calls'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    conversationIdx: index('orrey_messages_conversation_idx').on(table.conversationId),
    organizationIdx: index('orrey_messages_organization_idx').on(table.organizationId),
    conversationCreatedIdx: index('orrey_messages_conversation_created_idx').on(
      table.conversationId,
      table.createdAt
    ),
  })
);

export type OrreyConversation = typeof orreyConversations.$inferSelect;
export type NewOrreyConversation = typeof orreyConversations.$inferInsert;
export type OrreyMessage = typeof orreyMessages.$inferSelect;
export type NewOrreyMessage = typeof orreyMessages.$inferInsert;

export type OrreyMessageRole = 'user' | 'assistant' | 'tool';
