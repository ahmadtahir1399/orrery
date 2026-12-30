'use client';

import { useTranslations } from 'next-intl';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

export type MentionMember = {
  userId: string;
  name: string | null;
  image: string | null;
  handle: string;
};

const MAX_SUGGESTIONS = 6;

/** Members matching a partial @query: handle/name prefix first, then substring. */
export function filterMentionMembers(members: MentionMember[], query: string): MentionMember[] {
  const q = query.toLowerCase();
  const scored = members
    .map((member) => {
      const handle = member.handle.toLowerCase();
      const name = (member.name || '').toLowerCase();
      const words = name.split(/\s+/);
      let score = -1;
      if (!q) score = 0;
      else if (handle.startsWith(q)) score = 3;
      else if (words.some((word) => word.startsWith(q))) score = 2;
      else if (handle.includes(q) || name.includes(q)) score = 1;
      return { member, score };
    })
    .filter((entry) => entry.score >= 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        (left.member.name || left.member.handle).localeCompare(
          right.member.name || right.member.handle
        )
    );
  return scored.slice(0, MAX_SUGGESTIONS).map((entry) => entry.member);
}

function initials(value: string) {
  return (
    value
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || '?'
  );
}

/**
 * Suggestion list shown above the composer while typing `@name`. Keyboard
 * handling lives in the composer (it owns focus); this renders the options and
 * supports pointer selection.
 */
export function ChatMentionPicker({
  id,
  members,
  activeIndex,
  onSelect,
  onHover,
}: {
  id: string;
  members: MentionMember[];
  activeIndex: number;
  onSelect: (member: MentionMember) => void;
  onHover: (index: number) => void;
}) {
  const t = useTranslations('workspaceTools');

  return (
    <div className="surface-card animate-pop-in absolute bottom-full start-0 z-20 mb-2 w-72 max-w-full overflow-hidden rounded-md p-1 shadow-md">
      <div className="text-muted-foreground px-2 py-1 text-[11px] font-medium">
        {t('chat.mentions.listLabel')}
      </div>
      {members.length === 0 ? (
        <div className="text-muted-foreground px-2 py-2 text-xs">
          {t('chat.mentions.noMatches')}
        </div>
      ) : (
        <ul id={id} role="listbox" aria-label={t('chat.mentions.listLabel')}>
          {members.map((member, index) => {
            const label = member.name || member.handle;
            return (
              <li
                key={member.userId}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                // Keep focus in the textarea while picking with the pointer.
                onMouseDown={(event) => {
                  event.preventDefault();
                  onSelect(member);
                }}
                onMouseEnter={() => onHover(index)}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors duration-150',
                  index === activeIndex ? 'bg-accent text-foreground' : 'text-foreground/90'
                )}
              >
                <Avatar className="h-5 w-5">
                  <AvatarImage src={member.image || undefined} alt="" />
                  <AvatarFallback className="text-[9px]">{initials(label)}</AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <span className="text-muted-foreground truncate text-xs">@{member.handle}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
