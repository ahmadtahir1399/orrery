/**
 * @jest-environment node
 */

const dbSelectMock = jest.fn();
const insertValuesMock = jest.fn();
const publishEventMock = jest.fn();

jest.mock('@orrery/db', () => {
  const table = new Proxy({}, { get: (_target, prop) => String(prop) });
  return {
    and: (...args: unknown[]) => ({ type: 'and', args }),
    eq: (left: unknown, right: unknown) => ({ type: 'eq', left, right }),
    inArray: (left: unknown, right: unknown) => ({ type: 'inArray', left, right }),
    db: {
      select: (...args: unknown[]) => dbSelectMock(...args),
      insert: () => ({
        values: (rows: Array<{ userId: string }>) => {
          insertValuesMock(rows);
          return {
            returning: () =>
              Promise.resolve(rows.map((row, index) => ({ id: `n-${index}`, userId: row.userId }))),
          };
        },
      }),
    },
    notifications: table,
    notificationPreferences: table,
    users: table,
  };
});

jest.mock('@/lib/realtime/events', () => ({
  publishEvent: (...args: unknown[]) => publishEventMock(...args),
}));

import {
  buildChatMessagePreview,
  buildChatRoomLink,
  notifyChatMentionsNow,
} from '../chat-notifications';

function chainable<T>(result: T) {
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: () => Promise.resolve(result),
    then: (resolve: (value: T) => unknown) => resolve(result),
  };
  return chain;
}

function mockSelectSequence(...results: unknown[][]) {
  const queue = [...results];
  dbSelectMock.mockImplementation(() => chainable(queue.shift() ?? []));
}

const PARAMS = {
  organizationId: 'org-1',
  projectId: 'project-1',
  projectKey: 'OPS',
  projectName: 'Operations',
  roomId: 'room-1',
  roomKind: 'channel' as const,
  roomTitle: 'Incidents',
  issueId: null,
  actorUserId: 'actor',
  body: 'Hey @ada, can you   look at this?',
  recipientUserIds: ['actor', 'ada', 'grace', 'ada'],
};

describe('notifyChatMentionsNow', () => {
  beforeEach(() => {
    dbSelectMock.mockReset();
    insertValuesMock.mockReset();
    publishEventMock.mockReset();
  });

  it('notifies each mentioned user once, skipping the author and opted-out users', async () => {
    mockSelectSequence(
      [{ userId: 'grace', enableInApp: true, inAppOnMentioned: false }],
      [{ name: 'Actor Person', email: 'actor@example.com', image: null }]
    );

    await notifyChatMentionsNow(PARAMS);

    expect(insertValuesMock).toHaveBeenCalledTimes(1);
    const rows = insertValuesMock.mock.calls[0]![0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: 'ada',
      type: 'mention',
      link: '/projects/OPS/chat?roomId=room-1',
      projectId: 'project-1',
      actorId: 'actor',
    });

    expect(publishEventMock).toHaveBeenCalledWith(
      'notification.created',
      'actor',
      expect.objectContaining({
        organizationId: 'org-1',
        targetUserId: 'ada',
        roomId: 'room-1',
        notification: expect.objectContaining({
          notificationId: 'n-0',
          kind: 'chat_mention',
          actorName: 'Actor Person',
          roomTitle: 'Incidents',
          preview: 'Hey @ada, can you look at this?',
        }),
      })
    );
  });

  it('does nothing when only the author was mentioned', async () => {
    await notifyChatMentionsNow({ ...PARAMS, recipientUserIds: ['actor'] });

    expect(dbSelectMock).not.toHaveBeenCalled();
    expect(insertValuesMock).not.toHaveBeenCalled();
    expect(publishEventMock).not.toHaveBeenCalled();
  });
});

describe('chat notification helpers', () => {
  it('links issue threads to the issue and other rooms to the project chat', () => {
    expect(
      buildChatRoomLink({ projectKey: 'OPS', roomId: 'r', roomKind: 'issue_thread', issueId: 'i' })
    ).toBe('/issues/i');
    expect(
      buildChatRoomLink({
        projectKey: 'OPS',
        roomId: 'r',
        roomKind: 'document_thread',
        issueId: null,
      })
    ).toBe('/projects/OPS/chat?roomId=r');
  });

  it('collapses whitespace and truncates long previews', () => {
    expect(buildChatMessagePreview('a\n\n  b')).toBe('a b');
    expect(buildChatMessagePreview('x'.repeat(200), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});
