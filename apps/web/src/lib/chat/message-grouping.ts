/**
 * Layout metadata for a chat timeline: where day dividers go and which
 * messages continue the previous author's run (rendered without a repeated
 * avatar/name header). Pure so it is easy to test.
 */

export type GroupableMessage = {
  id: string;
  createdAt: string;
  deletedAt: string | null;
  author: { id: string };
};

export type GroupedMessage<T extends GroupableMessage> = {
  message: T;
  /** Local calendar day, `YYYY-MM-DD`. */
  dayKey: string;
  showDayDivider: boolean;
  isContinuation: boolean;
};

/** Consecutive messages by one author within this window share a header. */
export const MESSAGE_GROUP_WINDOW_MS = 5 * 60 * 1000;

export function toLocalDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function groupConversationMessages<T extends GroupableMessage>(
  messages: T[],
  windowMs = MESSAGE_GROUP_WINDOW_MS
): GroupedMessage<T>[] {
  let previous: T | null = null;
  let previousDay: string | null = null;

  return messages.map((message) => {
    const createdAt = new Date(message.createdAt);
    const dayKey = toLocalDayKey(createdAt);
    const showDayDivider = dayKey !== previousDay;
    const isContinuation = Boolean(
      previous &&
        !showDayDivider &&
        previous.author.id === message.author.id &&
        !previous.deletedAt &&
        !message.deletedAt &&
        createdAt.getTime() - new Date(previous.createdAt).getTime() < windowMs
    );
    previous = message;
    previousDay = dayKey;
    return { message, dayKey, showDayDivider, isContinuation };
  });
}
