import { groupConversationMessages } from '../message-grouping';

function message(id: string, authorId: string, createdAt: string, deletedAt: string | null = null) {
  return { id, createdAt, deletedAt, author: { id: authorId } };
}

describe('groupConversationMessages', () => {
  it('collapses consecutive messages by one author inside the window', () => {
    const grouped = groupConversationMessages([
      message('1', 'a', '2026-11-26T10:00:00'),
      message('2', 'a', '2026-11-26T10:03:00'),
      message('3', 'b', '2026-11-26T10:04:00'),
      message('4', 'b', '2026-11-26T10:20:00'),
    ]);

    expect(grouped.map((entry) => entry.isContinuation)).toEqual([false, true, false, false]);
    expect(grouped.map((entry) => entry.showDayDivider)).toEqual([true, false, false, false]);
  });

  it('starts a new day with a divider and never continues across it', () => {
    const grouped = groupConversationMessages([
      message('1', 'a', '2026-11-25T23:59:00'),
      message('2', 'a', '2026-11-26T00:01:00'),
    ]);

    expect(grouped[1]).toMatchObject({ showDayDivider: true, isContinuation: false });
  });

  it('does not merge deleted messages into a run', () => {
    const grouped = groupConversationMessages([
      message('1', 'a', '2026-11-26T10:00:00', '2026-11-26T10:01:00'),
      message('2', 'a', '2026-11-26T10:02:00'),
    ]);

    expect(grouped[1]?.isContinuation).toBe(false);
  });
});
