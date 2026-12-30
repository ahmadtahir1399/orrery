/**
 * Shared email-safe layout primitives.
 *
 * All email HTML in Orrery should compose through these helpers so the
 * visual language stays consistent with the product (emerald action color with
 * near-black ink, a crisp white card on a soft neutral canvas).
 *
 * Rules for email HTML:
 *   - inline styles only (no <style> tags, no classes)
 *   - table-based layout (Outlook/Gmail compatibility)
 *   - MSO VML fallback for buttons
 *   - 600px max content width
 *   - NEVER put double quotes inside a style value: every style attribute is
 *     double-quoted, so a `"` ends it early and Gmail then drops the whole
 *     declaration (this is why font stacks use single quotes).
 *
 * Merge tokens ({{x}}) are replaced by the caller's variable map downstream.
 * Bespoke emails that never pass through that replacement must give
 * `renderShell` a `context` so the footer carries real links instead of tokens.
 */

// Figtree renders where installed; every other client falls back to the
// platform UI face, which keeps text crisp without remote font loading.
export const EMAIL_FONT =
  "Figtree,'Segoe UI',-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif";

export const EMAIL_MONO_FONT =
  "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

export const EMAIL_COLORS = {
  // Emerald palette (mirrors apps/web globals.css tokens). `brand` is a fill
  // that always carries `onBrand` ink; green text uses `brandText`.
  brand: '#3ecf8e',
  brandHover: '#24b47e',
  brandText: '#007a47',
  brandTint: '#e8f8f0',
  brandTintBorder: '#bfead4',
  onBrand: '#0f1f17',
  // Surfaces
  page: '#f3f4f2',
  card: '#ffffff',
  subtle: '#f7f8f7',
  elevated: '#ffffff',
  border: '#e3e5e2',
  // Text
  heading: '#111311',
  body: '#3a3f3b',
  muted: '#6a706b',
  faint: '#8d938e',
  // Semantic
  success: '#007a47',
  warning: '#984f06',
  danger: '#c5202b',
  info: '#2162ca',
} as const;

/** Escape a value for safe use inside HTML text or a double-quoted attribute. */
export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------------------------------------------------------------------------
// Primary shell — branded card with kicker, heading, body and CTA.
// ---------------------------------------------------------------------------

/**
 * Real values for the footer of emails that are not merged through
 * `replaceVariables`. When omitted, the footer keeps `{{appUrl}}`,
 * `{{unsubscribeUrl}}` and `{{organizationName}}` tokens for the template path.
 */
export interface EmailShellContext {
  appUrl: string;
  /** Shown in the "why you got this" line; omit for account-level mail. */
  organizationName?: string;
  /** Notification-settings link; omit for transactional mail (verify, reset, invite). */
  manageUrl?: string;
}

export interface RenderShellArgs {
  kicker: string;
  heading: string;
  body: string;
  ctaLabel?: string;
  ctaUrl?: string;
  /** Optional sub-heading line below the main heading. */
  subheading?: string;
  /** Optional preview text shown by inbox clients before the user opens the email. */
  preheader?: string;
  /** Muted note rendered below the CTA, inside the card (e.g. a link fallback). */
  afterCta?: string;
  context?: EmailShellContext;
}

const ARROW = '&#8594;';

function renderButton(label: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0 0;"><tr><td align="left">
<!--[if mso]>
<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:48px;v-text-anchor:middle;width:232px;" arcsize="17%" stroke="f" fillcolor="${EMAIL_COLORS.brand}">
<w:anchorlock/>
<center style="color:${EMAIL_COLORS.onBrand};font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${label} ${ARROW}</center>
</v:roundrect>
<![endif]-->
<!--[if !mso]><!-- -->
<a href="${url}" target="_blank" style="background-color:${EMAIL_COLORS.brand};color:${EMAIL_COLORS.onBrand};display:inline-block;font-family:${EMAIL_FONT};font-size:15px;font-weight:600;line-height:20px;padding:14px 26px;text-decoration:none;border-radius:8px;border:1px solid ${EMAIL_COLORS.brandHover};mso-hide:all;">${label}&nbsp;&nbsp;${ARROW}</a>
<!--<![endif]-->
</td></tr></table>`;
}

function renderLogo(href: string | null): string {
  const mark = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;vertical-align:middle;"><tr><td width="30" height="30" align="center" valign="middle" style="width:30px;height:30px;background-color:${EMAIL_COLORS.brand};border-radius:8px;font-family:${EMAIL_FONT};font-size:15px;font-weight:700;line-height:30px;color:${EMAIL_COLORS.onBrand};">O</td></tr></table>`;
  const word = `<span style="display:inline-block;vertical-align:middle;padding-left:10px;font-family:${EMAIL_FONT};font-size:18px;font-weight:700;letter-spacing:-0.02em;color:${EMAIL_COLORS.heading};">Orrery</span>`;
  const inner = `${mark}${word}`;
  return href
    ? `<a href="${href}" target="_blank" style="text-decoration:none;color:${EMAIL_COLORS.heading};">${inner}</a>`
    : inner;
}

export function renderShell(args: RenderShellArgs): string {
  const { kicker, heading, subheading, body, ctaLabel, ctaUrl, preheader, afterCta, context } =
    args;

  const appUrl = context ? context.appUrl.replace(/\/+$/, '') : '{{appUrl}}';
  const manageUrl = context ? context.manageUrl : '{{unsubscribeUrl}}';
  const reason = context
    ? context.organizationName
      ? `You're receiving this because you're a member of ${escapeEmailHtml(context.organizationName)} on Orrery.`
      : "You're receiving this because of activity on your Orrery account."
    : "You're receiving this because you're a member of {{organizationName}} on Orrery.";

  const cta = ctaLabel && ctaUrl ? renderButton(ctaLabel, ctaUrl) : '';

  const subheadHtml = subheading
    ? `<p style="margin:0 0 20px 0;font-family:${EMAIL_FONT};font-size:16px;line-height:1.55;color:${EMAIL_COLORS.muted};">${subheading}</p>`
    : '';

  // Trailing zero-width spacers stop clients from padding the preview with body text.
  const preheaderHtml = preheader
    ? `<div style="display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0;mso-hide:all;">${preheader}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>`
    : '';

  const afterCtaHtml = afterCta
    ? `<tr><td style="padding:0 44px 32px 44px;">${afterCta}</td></tr>`
    : '';

  const footerLink = (href: string, label: string) =>
    `<a href="${href}" target="_blank" style="color:${EMAIL_COLORS.muted};text-decoration:underline;">${label}</a>`;
  const footerLinks = [
    manageUrl ? footerLink(manageUrl, 'Notification settings') : '',
    footerLink(appUrl, 'Open Orrery'),
    footerLink(`${appUrl}/help`, 'Help center'),
  ]
    .filter(Boolean)
    .join(`&nbsp;&nbsp;<span style="color:${EMAIL_COLORS.border};">|</span>&nbsp;&nbsp;`);

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="x-apple-disable-message-reformatting"/><meta name="color-scheme" content="light only"/><meta name="supported-color-schemes" content="light only"/><title>Orrery</title></head>
<body data-email-style="clinical" style="margin:0;padding:0;background-color:${EMAIL_COLORS.page};font-family:${EMAIL_FONT};color:${EMAIL_COLORS.heading};-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;">
${preheaderHtml}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${EMAIL_COLORS.page};"><tr><td align="center" style="padding:36px 12px 40px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">
<tr><td style="padding:0 8px 22px 8px;">${renderLogo(context ? appUrl : '{{appUrl}}')}</td></tr>
<tr><td style="background-color:${EMAIL_COLORS.card};border:1px solid ${EMAIL_COLORS.border};border-radius:16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td height="6" style="height:6px;font-size:0;line-height:0;background-color:${EMAIL_COLORS.brand};border-radius:16px 16px 0 0;">&nbsp;</td></tr>
<tr><td style="padding:38px 44px ${afterCta ? '28px' : '40px'} 44px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;"><tr><td style="background-color:${EMAIL_COLORS.brandTint};border:1px solid ${EMAIL_COLORS.brandTintBorder};border-radius:999px;padding:4px 12px;font-family:${EMAIL_FONT};font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${EMAIL_COLORS.brandText};">${kicker}</td></tr></table>
<h1 style="margin:0 0 12px 0;font-family:${EMAIL_FONT};font-size:28px;font-weight:700;line-height:1.25;color:${EMAIL_COLORS.heading};letter-spacing:-0.02em;">${heading}</h1>
${subheadHtml}
${body}
${cta}
</td></tr>
${afterCtaHtml}
</table>
</td></tr>
<tr><td align="center" style="padding:26px 16px 0 16px;font-family:${EMAIL_FONT};font-size:12px;line-height:1.6;color:${EMAIL_COLORS.muted};">${footerLinks}</td></tr>
<tr><td align="center" style="padding:10px 24px 0 24px;font-family:${EMAIL_FONT};font-size:12px;line-height:1.6;color:${EMAIL_COLORS.faint};">${reason}</td></tr>
<tr><td align="center" style="padding:14px 24px 0 24px;font-family:${EMAIL_FONT};font-size:11px;line-height:1.6;color:${EMAIL_COLORS.faint};letter-spacing:0.02em;">Orrery &middot; Every moving part of the work, in view.</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

// ---------------------------------------------------------------------------
// Building blocks callers compose into the `body` slot of renderShell().
// ---------------------------------------------------------------------------

/** Paragraph with body-text styling. */
export function paragraph(text: string, opts?: { muted?: boolean; spacingTop?: number }): string {
  const color = opts?.muted ? EMAIL_COLORS.muted : EMAIL_COLORS.body;
  const size = opts?.muted ? 13 : 15;
  const marginTop = opts?.spacingTop ?? 0;
  return `<p style="margin:${marginTop}px 0 0 0;font-family:${EMAIL_FONT};font-size:${size}px;line-height:1.65;color:${color};">${text}</p>`;
}

/**
 * "Button not working?" block with the raw URL in a copyable box. Pass the
 * result as `afterCta` so it sits under the button, separated by a rule.
 */
export function linkFallback(url: string, note?: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${EMAIL_COLORS.border};"><tr><td style="padding-top:22px;">
<p style="margin:0 0 8px 0;font-family:${EMAIL_FONT};font-size:13px;line-height:1.5;color:${EMAIL_COLORS.muted};">Button not working? Copy this link into your browser:</p>
<p style="margin:0;padding:10px 12px;background-color:${EMAIL_COLORS.subtle};border:1px solid ${EMAIL_COLORS.border};border-radius:6px;font-family:${EMAIL_MONO_FONT};font-size:12px;line-height:1.5;word-break:break-all;"><a href="${url}" target="_blank" style="color:${EMAIL_COLORS.brandText};text-decoration:none;">${url}</a></p>
${note ? `<p style="margin:14px 0 0 0;font-family:${EMAIL_FONT};font-size:13px;line-height:1.55;color:${EMAIL_COLORS.muted};">${note}</p>` : ''}
</td></tr></table>`;
}

/** Two-column meta row (muted label on the left, value on the right). */
export function metaRow(label: string, value: string): string {
  return `<tr>
<td style="padding:11px 0;border-bottom:1px solid ${EMAIL_COLORS.border};font-family:${EMAIL_FONT};font-size:13px;color:${EMAIL_COLORS.muted};width:130px;vertical-align:top;">${label}</td>
<td style="padding:11px 0;border-bottom:1px solid ${EMAIL_COLORS.border};font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.heading};vertical-align:top;">${value}</td>
</tr>`;
}

export function metaTable(rows: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:22px 0 4px 0;border-top:1px solid ${EMAIL_COLORS.border};">${rows}</table>`;
}

/** Quote-style block for comments / mentions. */
export function quoteBlock(content: string, opts?: { accent?: string }): string {
  const accent = opts?.accent || EMAIL_COLORS.brand;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:20px 0 4px 0;"><tr><td style="background-color:${EMAIL_COLORS.subtle};border-left:3px solid ${accent};border-radius:0 8px 8px 0;padding:16px 20px;font-family:${EMAIL_FONT};font-size:15px;line-height:1.65;color:${EMAIL_COLORS.body};">${content}</td></tr></table>`;
}

type InfoCardTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';
const INFO_CARD_PALETTE: Record<InfoCardTone, { bg: string; border: string; accent: string }> = {
  neutral: { bg: EMAIL_COLORS.subtle, border: EMAIL_COLORS.border, accent: EMAIL_COLORS.heading },
  success: { bg: '#eefaf4', border: '#c6ebd8', accent: '#007a47' },
  warning: { bg: '#fdf6ea', border: '#f1dbb4', accent: '#984f06' },
  danger: { bg: '#fdf0f1', border: '#f3c9cd', accent: '#c5202b' },
  info: { bg: '#eef4fd', border: '#c9daf4', accent: '#2162ca' },
};

/** Bordered info card with title and body — for context summaries. */
export function infoCard(args: { title: string; body: string; tone?: InfoCardTone }): string {
  const p = INFO_CARD_PALETTE[args.tone ?? 'neutral'];
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:22px 0 4px 0;"><tr><td style="background-color:${p.bg};border:1px solid ${p.border};border-radius:10px;padding:18px 20px;">
<p style="margin:0 0 8px 0;font-family:${EMAIL_FONT};font-size:11px;line-height:16px;font-weight:700;color:${p.accent};letter-spacing:0.08em;text-transform:uppercase;">${args.title}</p>
<div style="font-family:${EMAIL_FONT};font-size:14px;line-height:1.6;color:${EMAIL_COLORS.body};">${args.body}</div>
</td></tr></table>`;
}

type ChipTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';
const CHIP_PALETTE: Record<ChipTone, { bg: string; color: string; border: string }> = {
  neutral: { bg: '#f1f2f0', color: '#3a3f3b', border: '#e3e5e2' },
  success: { bg: '#e8f8f0', color: '#007a47', border: '#bfead4' },
  warning: { bg: '#fdf4e6', color: '#984f06', border: '#f1dbb4' },
  danger: { bg: '#fdeeef', color: '#c5202b', border: '#f3c9cd' },
  info: { bg: '#eaf1fc', color: '#2162ca', border: '#c9daf4' },
  brand: { bg: '#e8f8f0', color: '#007a47', border: '#bfead4' },
};

/** Inline status / priority chip. */
export function chip(text: string, opts?: { tone?: ChipTone }): string {
  const p = CHIP_PALETTE[opts?.tone ?? 'neutral'];
  return `<span style="display:inline-block;background-color:${p.bg};color:${p.color};border:1px solid ${p.border};border-radius:999px;font-family:${EMAIL_FONT};font-size:12px;padding:2px 10px;font-weight:600;letter-spacing:0.01em;line-height:18px;">${text}</span>`;
}

/** Actor row with avatar initial and name/email. */
export function actorRow(args: { name: string; email?: string; action?: string }): string {
  // Templates pass a merge token such as `{{actorName}}`; its initial is only
  // known after substitution, so emit the derived `{{actorNameInitial}}` token.
  const token = /^\{\{(\w+)\}\}$/.exec(args.name.trim());
  const initial = token
    ? `{{${token[1]}Initial}}`
    : (args.name || args.email || '?').trim().charAt(0).toUpperCase();
  const subtitle = args.email || args.action || '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 4px 0;">
<tr>
<td width="42" style="vertical-align:middle;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="38" height="38" align="center" valign="middle" style="width:38px;height:38px;background-color:${EMAIL_COLORS.brandTint};border:1px solid ${EMAIL_COLORS.brandTintBorder};color:${EMAIL_COLORS.brandText};border-radius:19px;font-family:${EMAIL_FONT};font-size:15px;font-weight:700;line-height:38px;">${initial}</td></tr></table>
</td>
<td style="padding-left:12px;vertical-align:middle;">
<div style="font-family:${EMAIL_FONT};font-size:14px;font-weight:600;color:${EMAIL_COLORS.heading};line-height:1.3;">${args.name}</div>
${subtitle ? `<div style="font-family:${EMAIL_FONT};font-size:13px;color:${EMAIL_COLORS.muted};line-height:1.4;margin-top:2px;">${subtitle}</div>` : ''}
</td>
</tr>
</table>`;
}

/** Stat grid row — up to 4 cells side by side with value + label. */
export function statGrid(
  stats: Array<{ value: string | number; label: string; tone?: 'neutral' | 'success' | 'brand' }>
): string {
  const cellWidth = `${Math.floor(100 / Math.max(stats.length, 1))}%`;
  const cells = stats
    .map((s) => {
      const color =
        s.tone === 'success'
          ? EMAIL_COLORS.success
          : s.tone === 'brand'
            ? EMAIL_COLORS.brandText
            : EMAIL_COLORS.heading;
      return `<td align="center" valign="top" width="${cellWidth}" style="width:${cellWidth};padding:16px 8px;background-color:${EMAIL_COLORS.subtle};border:1px solid ${EMAIL_COLORS.border};border-radius:10px;">
<div style="font-family:${EMAIL_FONT};font-size:26px;font-weight:700;color:${color};line-height:1.15;letter-spacing:-0.02em;">${s.value}</div>
<div style="font-family:${EMAIL_FONT};font-size:11px;color:${EMAIL_COLORS.muted};text-transform:uppercase;letter-spacing:0.08em;font-weight:600;margin-top:6px;">${s.label}</div>
</td>`;
    })
    .join('<td width="8" style="width:8px;">&nbsp;</td>');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:22px 0 4px 0;"><tr>${cells}</tr></table>`;
}

/** Divider line with optional padding. */
export function divider(): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:24px 0 6px 0;"><tr><td style="border-top:1px solid ${EMAIL_COLORS.border};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;
}

/** Simple section heading inside the card. */
export function sectionHeading(text: string): string {
  return `<h2 style="margin:22px 0 8px 0;font-family:${EMAIL_FONT};font-size:15px;font-weight:700;color:${EMAIL_COLORS.heading};letter-spacing:-0.01em;">${text}</h2>`;
}

/** Checklist built as table rows (more reliable across clients than <ul>). */
export function bulletList(items: string[]): string {
  const rows = items
    .map(
      (item) =>
        `<tr><td valign="top" width="26" style="padding:5px 10px 5px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="18" height="18" align="center" valign="middle" style="width:18px;height:18px;background-color:${EMAIL_COLORS.brand};border-radius:9px;font-family:${EMAIL_FONT};font-size:11px;font-weight:700;line-height:18px;color:${EMAIL_COLORS.onBrand};">&#10003;</td></tr></table></td><td style="padding:5px 0;font-family:${EMAIL_FONT};font-size:14px;color:${EMAIL_COLORS.body};line-height:1.55;">${item}</td></tr>`
    )
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 4px 0;">${rows}</table>`;
}

/**
 * Short plain-text footer appended to every text/* alternative. Without a
 * context it keeps merge tokens for the `replaceVariables` template path.
 */
export function textFooter(context?: EmailShellContext): string {
  if (!context) {
    return (
      '\n\n---\n' +
      'Notification settings: {{unsubscribeUrl}}\n' +
      "You're receiving this because you're a member of {{organizationName}} on Orrery."
    );
  }
  const lines = ['\n\n---'];
  if (context.manageUrl) lines.push(`Notification settings: ${context.manageUrl}`);
  lines.push(`Open Orrery: ${context.appUrl.replace(/\/+$/, '')}`);
  lines.push(
    context.organizationName
      ? `You're receiving this because you're a member of ${context.organizationName} on Orrery.`
      : "You're receiving this because of activity on your Orrery account."
  );
  return lines.join('\n');
}
