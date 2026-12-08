/**
 * Native (no-LLM) fallback for Orrey.
 *
 * Deterministic and free — always available even with no AI key
 * configured and no budget consumed, matching the "native planner"
 * pattern already used by `draft-issue.ts`. Deliberately modest: it only
 * confidently handles the single-shot "create issue" shape the product
 * brief calls out explicitly, and is honest about its limits otherwise
 * rather than pretending to understand everything an LLM would.
 */

import type { OrreyWorkspaceSummary } from './system-prompt';

export interface NativeIntent {
  tool: 'create_issue';
  args: { projectId: string; title: string; priority: 'critical' | 'high' | 'medium' | 'low' | 'none' };
}

const PRIORITY_WORDS: Array<[RegExp, NativeIntent['args']['priority']]> = [
  [/\b(urgent|critical|blocker|asap|p0)\b/i, 'critical'],
  [/\bhigh\b/i, 'high'],
  [/\blow\b/i, 'low'],
];

/**
 * Try to extract a "create issue ... in <project> ... priority" request.
 * Returns null when the message doesn't confidently match — the caller
 * should fall back to a plain clarifying response, never a guess.
 */
export function tryParseNativeCreateIssue(
  message: string,
  summary: OrreyWorkspaceSummary
): NativeIntent | null {
  const lower = message.toLowerCase();
  if (!/\b(add|create|new|file)\b.*\bissue\b/i.test(lower)) return null;

  const project = summary.projects.find(
    (p) => lower.includes(p.name.toLowerCase()) || lower.includes(p.key.toLowerCase())
  );
  if (!project) return null;

  // Title heuristics: text after a colon, or inside quotes, else the whole
  // message minus the recognized project/priority words.
  const quoted = message.match(/["“]([^"”]{3,200})["”]/);
  const afterColon = message.match(/:\s*(.+)$/);
  const title = (quoted?.[1] ?? afterColon?.[1] ?? '').trim();
  if (!title) return null;

  let priority: NativeIntent['args']['priority'] = 'medium';
  for (const [pattern, value] of PRIORITY_WORDS) {
    if (pattern.test(lower)) {
      priority = value;
      break;
    }
  }

  return { tool: 'create_issue', args: { projectId: project.id, title, priority } };
}

export const NATIVE_FALLBACK_MESSAGE =
  "I can create a straightforward issue when you give me the project, a title, and (optionally) a priority in one message — for example \"add issue: UI/UX of buttons needs more attention in Jira Alternative, high priority\". For anything more open-ended, ask a workspace admin to connect an OpenAI or Anthropic key in Settings → AI & Agents so I can understand more flexible requests.";
