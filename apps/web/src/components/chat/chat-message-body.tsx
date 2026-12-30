'use client';

import { memo, useMemo } from 'react';
import { segmentMessageBody } from '@/lib/chat/mentions';
import { cn } from '@/lib/utils';

/**
 * Renders a chat message body with highlighted @mentions and clickable links.
 * Text stays plain text (no HTML injection); `whitespace-pre-wrap` on the
 * parent keeps the author's line breaks.
 */
export const ChatMessageBody = memo(function ChatMessageBody({
  body,
  selfAliases,
}: {
  body: string;
  /** Lowercased tokens that refer to the viewer, for a stronger highlight. */
  selfAliases: ReadonlySet<string>;
}) {
  const segments = useMemo(() => segmentMessageBody(body), [body]);

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === 'mention') {
          const isSelf = selfAliases.has(segment.token);
          return (
            <span
              key={index}
              className={cn(
                'rounded-sm px-0.5 font-medium',
                isSelf ? 'bg-primary/15 text-primary' : 'text-primary'
              )}
            >
              {segment.value}
            </span>
          );
        }
        if (segment.kind === 'link') {
          return (
            <a
              key={index}
              href={segment.value}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary break-all underline-offset-2 hover:underline"
            >
              {segment.value}
            </a>
          );
        }
        return <span key={index}>{segment.value}</span>;
      })}
    </>
  );
});
