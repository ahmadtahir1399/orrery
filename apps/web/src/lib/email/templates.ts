/**
 * Shared renderers for bespoke (non-BUILTIN_TEMPLATES) transactional emails.
 *
 * Each helper returns `{ subject, html, text }` so callers can feed the same
 * output into the production `sendEmail()` path and into the admin preview
 * endpoint without duplicating composition logic.
 *
 * These emails never pass through `replaceVariables`, so each one hands
 * `renderShell` a concrete footer `context` and escapes every user-supplied
 * value (names, organization/project names, request metadata) before it is
 * embedded in HTML.
 *
 * Live in `src/lib/email/` (not inside an `api/.../route.ts`) because Next.js
 * App Router forbids exporting arbitrary names from route modules — only the
 * handler methods + a small allowlist of config symbols are permitted.
 */

import {
  renderShell,
  paragraph,
  infoCard,
  bulletList,
  chip,
  linkFallback,
  metaTable,
  metaRow,
  escapeEmailHtml,
  textFooter,
  EMAIL_COLORS,
  EMAIL_MONO_FONT,
} from '@orrery/db';

/** Origin of an absolute link, used as the footer's "Open Orrery" target. */
export function emailOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || '').replace(/\/+$/, '');
  }
}

/**
 * Render the password-reset message (subject/html/text).
 *
 * `ip` is caller-supplied (untrusted) and may be empty; it is escaped before
 * being embedded in HTML.
 */
export function renderPasswordResetMessage(args: {
  resetUrl: string;
  ip?: string;
  requestedAt?: string;
}): { subject: string; html: string; text: string } {
  const { resetUrl } = args;
  const requestedAt = args.requestedAt || new Date().toUTCString();
  const context = { appUrl: emailOrigin(resetUrl) };

  const hasIp = Boolean(args.ip && args.ip !== 'unknown');
  const ipValue = hasIp
    ? `<span style="font-family:${EMAIL_MONO_FONT};font-size:13px;color:${EMAIL_COLORS.body};">${escapeEmailHtml(args.ip as string)}</span>`
    : '';

  const bodyHtml = [
    paragraph(
      'We received a request to reset the password for your Orrery account. Use the button below to choose a new one. The link expires in 1 hour.'
    ),
    metaTable(
      metaRow('Requested', escapeEmailHtml(requestedAt)) +
        (hasIp ? metaRow('From IP', ipValue) : '')
    ),
    infoCard({
      title: "Didn't request this?",
      tone: 'warning',
      body:
        "You can safely ignore this email. Your password won't change unless you open the link. " +
        'If you keep receiving these messages, change your password from your account settings.',
    }),
  ].join('\n');

  const html = renderShell({
    kicker: 'Security',
    heading: 'Reset your password',
    subheading: 'A password reset was requested for your Orrery account.',
    preheader: "This link expires in 1 hour. If you didn't request it, ignore this email.",
    body: bodyHtml,
    ctaLabel: 'Choose a new password',
    ctaUrl: resetUrl,
    afterCta: linkFallback(resetUrl),
    context,
  });

  const text =
    `Reset your Orrery password\n\n` +
    `Someone requested a password reset for your Orrery account at ${requestedAt}.` +
    (hasIp ? ` Request origin: ${args.ip}.` : '') +
    `\n\nOpen this link to reset your password (expires in 1 hour):\n${resetUrl}\n\n` +
    `If you didn't request this, you can safely ignore this email — your password won't change.` +
    textFooter(context);

  return { subject: 'Reset your Orrery password', html, text };
}

/** Render the org-invitation message (subject/html/text). */
export function renderInvitationMessage(args: {
  inviteeEmail: string;
  inviterName: string;
  orgName: string;
  role: string;
  addedProjectNames: string[];
  signupUrl: string;
  expiresAt?: Date;
  expiresInDays?: number;
}): { subject: string; html: string; text: string } {
  const { inviteeEmail, inviterName, orgName, role, addedProjectNames, signupUrl } = args;
  const context = { appUrl: emailOrigin(signupUrl), organizationName: orgName };
  const safeInviter = escapeEmailHtml(inviterName);
  const safeOrg = escapeEmailHtml(orgName);
  const expiryText = args.expiresAt
    ? `This invitation expires on ${args.expiresAt.toUTCString()}.`
    : '';

  const rows =
    metaRow('Workspace', `<strong>${safeOrg}</strong>`) +
    metaRow('Invited by', safeInviter) +
    metaRow('Your role', chip(escapeEmailHtml(role), { tone: 'brand' })) +
    (addedProjectNames.length > 0
      ? metaRow(
          'Projects',
          addedProjectNames.map((n) => chip(escapeEmailHtml(n), { tone: 'neutral' })).join(' ')
        )
      : '');

  const emailBody =
    paragraph(
      `<strong style="color:${EMAIL_COLORS.heading};">${safeInviter}</strong> invited you to join <strong style="color:${EMAIL_COLORS.heading};">${safeOrg}</strong> on Orrery, where your team plans projects, runs sprints and tracks every issue in one place.`
    ) +
    metaTable(rows) +
    infoCard({
      tone: 'success',
      title: 'What you get',
      body: bulletList([
        'Boards, backlog and sprints for every project',
        'Real-time updates, mentions and notifications',
        'Built-in chat and calls with your team',
      ]),
    }) +
    paragraph(
      `Sign up or sign in with <strong style="color:${EMAIL_COLORS.heading};">${escapeEmailHtml(inviteeEmail)}</strong> to accept.` +
        (expiryText ? ` ${escapeEmailHtml(expiryText)}` : ''),
      { muted: true, spacingTop: 18 }
    );

  const html = renderShell({
    kicker: 'Invitation',
    heading: `Join ${safeOrg} on Orrery`,
    subheading: `${safeInviter} wants you on the team.`,
    preheader: `${safeInviter} invited you to collaborate in ${safeOrg}.`,
    body: emailBody,
    ctaLabel: 'Accept invitation',
    ctaUrl: signupUrl,
    afterCta: linkFallback(
      signupUrl,
      expiryText
        ? 'Ask your workspace admin to resend the invite if the link has expired.'
        : undefined
    ),
    context,
  });

  const projectsTextLine =
    addedProjectNames.length > 0 ? `You'll be added to: ${addedProjectNames.join(', ')}\n\n` : '';
  const expiryTextLine = expiryText ? `${expiryText}\n\n` : '';

  const text =
    `${inviterName} invited you to ${orgName} on Orrery.\n\n` +
    `Role: ${role}\n\n` +
    projectsTextLine +
    expiryTextLine +
    `You'll get:\n- Boards, backlog and sprints for every project\n- Real-time updates, mentions and notifications\n- Built-in chat and calls with your team\n\n` +
    `Accept your invitation: ${signupUrl}\n` +
    `Sign up with ${inviteeEmail} to accept.` +
    textFooter(context);

  return {
    subject: `${inviterName} invited you to ${orgName} on Orrery`,
    html,
    text,
  };
}
