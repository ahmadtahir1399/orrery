/**
 * Orrery chat assistant — conversation + message persistence.
 *
 * Orrery is a natural-language front end over the *existing* issue/project
 * REST API: it has no bespoke write path of its own. These two tables only
 * hold conversational state (transcript + in-progress slot-filling) so a
 * user can resume a thread; every actual mutation Orrery performs is still
 * authorized, validated, and audited by the same code `/api/issues` and the
 * agent-policy guard already use for every other caller.
 *
 * Token cost is still accounted through the org-wide `llm_call_audit` /
 * `org_token_budgets` path (tagged `feature: 'orrey_chat'`). The separate
 * `orrey_usage` table only counts free messages a user spends on the
 * platform key, and `orrey_user_settings` holds a user's own key.
 */

import { pgTable, text, timestamp, jsonb, index, integer } from 'drizzle-orm/pg-core';
import { createId } from '@paralleldrive/cuid2';
import { organizations } from './organizations';
import { users } from './users';

/**
 * One row per chat thread. Conversations are private to the user who
 * started them — Orrery's shared *budget* is org-wide, but transcripts are
 * not; a teammate should not see another user's chat history.
 */
export const orreryConversations = pgTable(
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
    userUpdatedIdx: index('orrey_conversations_user_updated_idx').on(table.userId, table.updatedAt),
  })
);

/**
 * One row per turn (user message, assistant reply, or a tool-call record).
 * `role` is intentionally a free-form `text` column (not a pg enum) to match
 * the rest of this package's status/kind columns — `'user' | 'assistant' | 'tool'`
 * — kept out of the type system at the DB layer so adding a role never needs
 * a migration; the app-level type (`OrreryMessageRole`) is the source of truth.
 */
export const orreryMessages = pgTable(
  'orrey_messages',
  {
    id: text('id')
      .$defaultFn(() => createId())
      .primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => orreryConversations.id, { onDelete: 'cascade' }),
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

export type OrreryConversation = typeof orreryConversations.$inferSelect;
export type NewOrreryConversation = typeof orreryConversations.$inferInsert;
export type OrreryMessage = typeof orreryMessages.$inferSelect;
export type NewOrreryMessage = typeof orreryMessages.$inferInsert;

export type OrreryMessageRole = 'user' | 'assistant' | 'tool';

/**
 * A user's own AI provider key and model choice for Orrery. When present it
 * replaces the free platform allowance for that user. The key is stored as an
 * AES-256-GCM envelope (same scheme as workspace agent credentials) and is
 * never returned to the client after save; only `keyPreview` is.
 */
export const orreryUserSettings = pgTable('orrey_user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  keyIv: text('key_iv').notNull(),
  keyAuthTag: text('key_auth_tag').notNull(),
  keyCiphertext: text('key_ciphertext').notNull(),
  keyPreview: text('key_preview').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Free Orrery messages a user has spent on the platform key in the current
 * rolling 24-hour window. The window restarts lazily on the first message
 * after it expires, so no scheduled job is needed.
 */
export const orreryUsage = pgTable('orrey_usage', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull().defaultNow(),
  messagesUsed: integer('messages_used').notNull().default(0),
});

export type OrreryUserSettings = typeof orreryUserSettings.$inferSelect;
