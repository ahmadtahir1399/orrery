# Changelog

All notable changes to Orrery will be documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Theme customization: Settings → Appearance now offers ten light and ten dark
  themes (Orrery Light/Dark, Porcelain, Linen, Sage, Lavender, Blush, Glacier,
  Dune, Slate, Plum, Midnight, Obsidian, Carbon, Ember, Fjord, Evergreen,
  Nebula, Merlot, Abyss) with live previews. One light and one dark theme are
  chosen independently of the light/dark/system mode, switch instantly with a
  crossfade, persist locally, and sync across devices. Every palette is a
  complete token set (surfaces, rail, text, borders, action, status,
  categories, glass) generated from `src/lib/theme/palettes.ts`, with each
  text pairing verified against WCAG AA in tests. A new optional Glass visual
  style adds frosted, translucent surfaces over soft palette-tinted ambient
  light, and the gradients switch now drives that ambient light. The landing
  page, auth, setup, offline, and every workbench surface follow the active
  theme. Requires migration `0071_appearance_theme_palettes`
  (`user_appearance_settings.light_theme` / `dark_theme`); rows saved with
  the retired accent-only theme map to the closest pair.
- Real-time chat notifications: an @mention in project chat now creates an
  in-app notification that opens the exact room, and reaches the recipient's
  open tabs immediately as a toast with a chime. Settings → Notifications adds
  per-browser sound, chat-message tones, volume, and opt-in desktop
  notifications; the bell gets a quick mute toggle. Requires migration
  `0070_notification_links` (`notifications.link`).
- Chat: Enter sends (Shift+Enter for a new line), `@` autocompletes teammates,
  mentions and links are highlighted, typing indicators, messages grouped by
  author with day dividers, a "new messages" jump pill instead of forced
  scrolling, inline editing (↑ edits your last message), image previews,
  per-room drafts, and live unread badges for other channels.
- Calls: teammates who can see a room get an incoming-call alert (a ring,
  a toast with Join that opens the voice setup, and a desktop notification
  in the background) when someone starts a call there, and the live-calls
  list updates instantly instead of every 15 seconds. Tones play when people
  join or leave your call, Ctrl/⌘+D mutes from anywhere in the app, calls show
  their running duration, and phones get a floating call bar with mute and
  leave. Both call alerts and call tones can be switched off in Settings →
  Notifications.
- Resend email delivery: set `RESEND_API_KEY` and `EMAIL_FROM` to send
  invites, verification, password reset, and notification email through
  Resend, with retries, idempotency keys, category tags, and automatic SMTP
  fallback (`EMAIL_PROVIDER=auto|resend|smtp`). Admin → System → SMTP now shows
  the active transport and sends its test email through it.
- Branded workspace loading screen and in-shell route skeletons.
- Hosted Postgres such as Supabase: `DATABASE_URL` may point at the Supabase
  transaction pooler (port 6543 switches prepared statements off
  automatically, or set `DATABASE_PREPARE=false`), `DATABASE_MIGRATION_URL`
  runs migrations over a session or direct connection, and
  `DATABASE_POOL_MAX` sizes the client pool. See `.env.example`.

### Changed

- Docker Compose builds the web image from the checkout on every `up`
  instead of pulling the upstream registry image, and `APP_NAME` defaults to
  Orrery. `docker-compose.supabase.yml` runs the stack against Supabase
  instead of the bundled Postgres container.
- The product is named **Orrery** everywhere. Package scopes (`@orrery/*`),
  environment variables (`ORRERY_*`), webhook headers (`X-Orrery-*`), storage
  keys, script and nginx file names, and the default database, container, and
  image names all use the `orrery` prefix. **Upgrading:** rename any custom
  environment variables, update webhook receivers and MCP client settings, and
  set `POSTGRES_DB` explicitly if an existing database uses another name.
- New visual system inspired by Supabase's public design language: white and
  near-black neutrals, a single emerald action fill with dark text, and an
  accessible darker green for text. Every text pairing meets WCAG AA in light
  and dark mode.
- Replaced IBM Plex with Figtree as the default interface font (existing
  `ibm` preferences migrate automatically); cards use a 12px radius.
- Redesigned the landing page around the product itself, rendered in code
  instead of screenshots: a live workspace where a card is dragged into review,
  an agent run creates an issue, and counts tick, with floating activity and
  agent panels in 3D, a sweeping border light, and an animated hero grid. The
  product tour shows live issue, board, and sprint views, and the feature bento
  uses living illustrations (3D keycaps driving a command palette, agents wired
  to a raised board, a live velocity chart, import rows that deliver issues, a
  field tray, and two people editing one issue). All motion respects reduced
  motion and the in-app animation setting, and the page is checked at 390px, in
  RTL, and in dark mode.
- The landing, footer, and sign-in screens no longer carry GitHub, Docker Hub,
  open-source, MIT, or self-hosting content; secondary calls to action sign in.
- Update checks against the upstream GitHub releases and Docker Hub tags are
  off by default; set `ORRERY_ENABLE_UPDATE_CHECK=true` to opt in.
- Redesigned the dashboard with a time-of-day greeting, a summary card with a
  completion bar, and a richer attention queue with due-date and status pills,
  plus explicit error and retry states.
- Email templates, app icons, the logo mark, and the social share image use
  the new brand.

### Fixed

- Chat messages received live no longer appear as your own (right-aligned,
  editable, deletable) for other participants.
- Signed-in pages no longer return 500 (or round-trip through the public URL)
  in Docker or behind a reverse proxy: the locale rewrite in the middleware
  keeps the origin the request arrived on instead of the `AUTH_URL` origin
  that Auth.js applies to `req.nextUrl`.
- Creating a project works from the dashboard: its "Create project" action
  opens the create dialog, one-word names get a valid key (for example
  `WEB`), invalid keys are explained before submit, and a not-yet-loaded
  organization no longer fails validation.
- The dashboard no longer flashes an empty state before issues load.
- Collapsed delivery analysis no longer fetches analytics or AI insights until
  it is opened.
- Skeleton placeholders are visible again in light and dark mode.
- Issues can change status again in self-serve and setup-wizard workspaces.
  New default workflows allow every status to move to every other status, and
  migration `0069` repairs auto-seeded workflows that had no transitions or the
  old linear chain; customised workflows are left unchanged. A rejected status
  change now shows an error instead of silently snapping back.
- Project cards and project settings show real issue and sprint counts.
- Jira imports can use the organization's connected Jira site (OAuth) instead
  of an email and API token, and import runs keep going after the response on
  serverless hosts.
- `GET /api/auth/signout` no longer returns 404; it signs out and returns to
  sign in.
- The Create Project dialog has a single close button, the issue modal's
  "Copy link" no longer sits under its close button on desktop, an empty
  Templates page explains how to add templates, and the Jira integration card
  no longer flashes a disabled "Connect Jira" button while loading.
- Workflows created in the workflow editor start with open transitions
  between their statuses, and a column added from the board is connected to
  the existing statuses, so issues can move. The status menu and the board
  now offer only the moves the workflow allows the current user, and grey out
  the rest.
- Jira imports bring over comments, issue types, the current sprint, and
  attachments. Assignees and comment authors are matched only among the
  importing organization's members, by email, linked Atlassian account, or a
  unique display name. The import wizard explains why a preview or run failed
  instead of showing only a status code.
- Opening an issue loads its detail panels with one request
  (`GET /api/issues/[issueId]/detail`) instead of a dozen, and the projects
  page and sidebar share one project list request.
- The realtime event stream is shared by the whole tab and survives
  component remounts and tab switches instead of reconnecting.
- `GET /api/docs/pages` returns 403 for an organization the caller cannot
  browse instead of an empty list.
- `pnpm ui:check` and `pnpm test` work from Windows checkouts and from
  worktrees under dot-folders.
