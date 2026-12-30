import { and, db, eq, inArray, notificationPreferences, notifications, users } from '@orrery/db';

import { publishEvent } from '@/lib/realtime/events';

export type ChatMentionNotificationParams = {
  organizationId: string;
  projectId: string;
  projectKey: string;
  projectName: string;
  roomId: string;
  roomKind: 'channel' | 'issue_thread' | 'document_thread';
  roomTitle: string | null;
  issueId: string | null;
  actorUserId: string;
  body: string;
  recipientUserIds: string[];
};

const PREVIEW_LIMIT = 140;

export function buildChatMessagePreview(body: string, limit = PREVIEW_LIMIT): string {
  const collapsed = body.replace(/\s+/g, ' ').trim();
  return collapsed.length > limit ? `${collapsed.slice(0, limit - 1).trimEnd()}…` : collapsed;
}

export function buildChatRoomLink(
  params: Pick<ChatMentionNotificationParams, 'projectKey' | 'roomId' | 'roomKind' | 'issueId'>
): string {
  if (params.roomKind === 'issue_thread' && params.issueId) {
    return `/issues/${params.issueId}`;
  }
  return `/projects/${encodeURIComponent(params.projectKey)}/chat?roomId=${encodeURIComponent(params.roomId)}`;
}

async function filterRecipientsByPreference(
  organizationId: string,
  userIds: string[]
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({
      userId: notificationPreferences.userId,
      enableInApp: notificationPreferences.enableInApp,
      inAppOnMentioned: notificationPreferences.inAppOnMentioned,
    })
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.organizationId, organizationId),
        inArray(notificationPreferences.userId, userIds)
      )
    );
  const optedOut = new Set(
    rows.filter((row) => !row.enableInApp || !row.inAppOnMentioned).map((row) => row.userId)
  );
  return userIds.filter((userId) => !optedOut.has(userId));
}

/**
 * Fire-and-forget: persist an in-app notification for each user mentioned in
 * a chat message and push it to their open tabs over the realtime stream.
 * Posting a message must never fail because notification delivery did.
 */
export function notifyChatMentions(params: ChatMentionNotificationParams): void {
  void notifyChatMentionsNow(params).catch((error) => {
    console.error('Chat mention notification error:', error);
  });
}

export async function notifyChatMentionsNow(params: ChatMentionNotificationParams): Promise<void> {
  const candidates = [...new Set(params.recipientUserIds)].filter(
    (userId) => userId !== params.actorUserId
  );
  const recipients = await filterRecipientsByPreference(params.organizationId, candidates);
  if (recipients.length === 0) return;

  const [actor] = await db
    .select({ name: users.name, email: users.email, image: users.image })
    .from(users)
    .where(eq(users.id, params.actorUserId))
    .limit(1);

  const actorName = actor?.name || actor?.email?.split('@')[0] || null;
  const preview = buildChatMessagePreview(params.body);
  const link = buildChatRoomLink(params);
  const where = params.roomTitle
    ? params.roomKind === 'channel'
      ? `#${params.roomTitle}`
      : params.roomTitle
    : params.projectName;

  // Stored copy follows the existing server-rendered notification convention;
  // the realtime toast is rendered client-side from the structured payload.
  const inserted = await db
    .insert(notifications)
    .values(
      recipients.map((userId) => ({
        userId,
        type: 'mention' as const,
        title: `Mentioned you in ${where}`,
        message: preview ? `mentioned you in ${where}: “${preview}”` : `mentioned you in ${where}`,
        issueId: params.issueId,
        projectId: params.projectId,
        actorId: params.actorUserId,
        actorType: 'user' as const,
        link,
      }))
    )
    .returning({ id: notifications.id, userId: notifications.userId });

  for (const row of inserted) {
    publishEvent('notification.created', params.actorUserId, {
      organizationId: params.organizationId,
      projectId: params.projectId,
      roomId: params.roomId,
      targetUserId: row.userId,
      notification: {
        notificationId: row.id,
        kind: 'chat_mention',
        link,
        actorName,
        actorImage: actor?.image || null,
        roomTitle: params.roomTitle,
        projectName: params.projectName,
        preview,
      },
    });
  }
}
