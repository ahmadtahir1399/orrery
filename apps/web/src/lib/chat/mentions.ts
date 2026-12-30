/**
 * Chat @mention helpers shared by the server (who was mentioned?) and the
 * client (composer autocomplete and message rendering). Pure functions only,
 * so this module is safe to import from both sides.
 *
 * A mention token is `@` followed by `[a-z0-9._-]+`. A member matches a token
 * when it equals any of their aliases: the email local part, the full name
 * without spaces, or any single word of their name (all lowercased).
 */

export type MentionCandidate = {
  userId: string;
  name: string | null;
  email: string | null;
};

const TOKEN_CHARS = /[^a-z0-9._-]/g;
/** Matches a mention token that starts the text or follows whitespace/punctuation. */
const MENTION_RE = /(^|[^a-z0-9._@-])@([a-z0-9._-]+)/gi;

function normalizeAlias(value: string | null | undefined) {
  return (value || '').toLowerCase().replace(TOKEN_CHARS, '');
}

function trimTrailingPunctuation(token: string) {
  return token.replace(/[._-]+$/, '');
}

export function getMentionAliases(candidate: MentionCandidate): Set<string> {
  const name = candidate.name?.toLowerCase() || '';
  const aliases = new Set<string>([
    ...name.split(/\s+/).map(normalizeAlias),
    normalizeAlias(name.replace(/\s+/g, '')),
    normalizeAlias(candidate.email?.split('@')[0]),
  ]);
  aliases.delete('');
  return aliases;
}

/**
 * The handle the composer inserts for a member. Prefers the email local part
 * (always ASCII and unique per workspace); falls back to the joined name.
 */
export function getMentionHandle(candidate: MentionCandidate): string {
  const fromEmail = trimTrailingPunctuation(normalizeAlias(candidate.email?.split('@')[0]));
  if (fromEmail) return fromEmail;
  const fromName = trimTrailingPunctuation(normalizeAlias(candidate.name?.replace(/\s+/g, '')));
  return fromName || candidate.userId.toLowerCase();
}

/** Lowercased mention tokens in a message body, in order of appearance. */
export function extractMentionTokens(body: string): string[] {
  const tokens: string[] = [];
  for (const match of body.matchAll(MENTION_RE)) {
    const token = trimTrailingPunctuation((match[2] || '').toLowerCase());
    if (token) tokens.push(token);
  }
  return tokens;
}

/** User ids of the candidates mentioned in `body`. */
export function extractMentionedUserIds(body: string, candidates: MentionCandidate[]): string[] {
  const tokens = new Set(extractMentionTokens(body));
  if (tokens.size === 0) return [];

  const mentioned = new Set<string>();
  for (const candidate of candidates) {
    for (const alias of getMentionAliases(candidate)) {
      if (tokens.has(alias)) {
        mentioned.add(candidate.userId);
        break;
      }
    }
  }
  return [...mentioned];
}

export type MessageSegment =
  | { kind: 'text'; value: string }
  | { kind: 'mention'; value: string; token: string }
  | { kind: 'link'; value: string };

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]}]/gi;

function splitLinks(text: string, segments: MessageSegment[]) {
  let cursor = 0;
  for (const match of text.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    if (index > cursor) segments.push({ kind: 'text', value: text.slice(cursor, index) });
    segments.push({ kind: 'link', value: match[0] });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) segments.push({ kind: 'text', value: text.slice(cursor) });
}

/** Split a message body into text, @mention and URL segments for rendering. */
export function segmentMessageBody(body: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  let cursor = 0;
  for (const match of body.matchAll(MENTION_RE)) {
    const prefix = match[1] || '';
    const start = (match.index ?? 0) + prefix.length;
    const rawToken = match[2] || '';
    const token = trimTrailingPunctuation(rawToken);
    if (!token) continue;
    if (start > cursor) splitLinks(body.slice(cursor, start), segments);
    segments.push({ kind: 'mention', value: `@${token}`, token: token.toLowerCase() });
    cursor = start + 1 + token.length;
  }
  if (cursor < body.length) splitLinks(body.slice(cursor), segments);
  return segments;
}

/**
 * The partial mention the caret is currently inside, if any — e.g. typing
 * `hi @ahm` with the caret after `m` yields `{ query: 'ahm', start: 3 }`.
 */
export function findActiveMentionQuery(
  value: string,
  caret: number
): { query: string; start: number } | null {
  const before = value.slice(0, caret);
  const match = /(^|[\s(])@([a-z0-9._-]*)$/i.exec(before);
  if (!match) return null;
  const query = match[2] || '';
  return { query: query.toLowerCase(), start: caret - query.length - 1 };
}

/** Replace the active partial mention with `@handle ` and return the new caret. */
export function applyMentionCompletion(
  value: string,
  caret: number,
  handle: string
): { value: string; caret: number } {
  const active = findActiveMentionQuery(value, caret);
  if (!active) return { value, caret };
  const insertion = `@${handle} `;
  const next = value.slice(0, active.start) + insertion + value.slice(caret).replace(/^\s+/, '');
  return { value: next, caret: active.start + insertion.length };
}
