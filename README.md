# Rizbandy

A public React/TypeScript application built with Vite and Bun. Public visitors
can view the league data; the owner signs in with the authorized email and a
password to edit it. Supabase provides authentication, PostgreSQL storage,
row-level security, and realtime updates. Vercel can host the frontend and
deploy it from GitHub.

## Run locally

**Prerequisite:** [Bun](https://bun.sh/)

```powershell
bun install
Copy-Item .env.example .env.local
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env.local` after
creating the Supabase project (see setup below), then run:

```powershell
bun run dev
bun run typecheck
bun run build
```

`VITE_SUPABASE_URL` must be the project URL (for example,
`https://<project-ref>.supabase.co`); do not put an API key in that variable.
Vite embeds both `VITE_` values during the build, so Vercel Production variables
must be corrected before triggering a new production deployment.

If these values are missing or still contain placeholders, the app remains
available with browser-local data and displays a Supabase setup warning rather
than failing during startup. Restart the Vite dev server after changing
`.env.local`; Vite reads these values when the server starts.

For mobile/LAN testing of weekly sign-ups without the optional signup-table
migration, also set `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`. The Vite
development server provides the same server-side `/api/motm` fallback used by
Vercel; the key stays server-side and must never use a `VITE_` prefix. The
dev server listens on `0.0.0.0`, so open its LAN address from the phone rather
than `localhost` (which points back to the phone itself).

The Supabase URL and publishable/anon key are public browser configuration.
Never add a service-role key, password, or other secret to a `VITE_` variable.
The app's anonymous read access makes all data in its shared `app_state` row
public, including finance records. Do not put private information in that row.
The deployment also sets browser security headers through `vercel.json`; these
do not replace Supabase row-level security or safe handling of public data.

## PWA, offline use, and delivery performance

The app includes a web manifest and a small service worker. The production
build script precaches the versioned entry JavaScript/CSS graph and app shell;
visited lazy-loaded chunks are cached as they are requested. Navigations use
the network first with a four-second timeout and fall back to the cached app
shell. Supabase, `/api/` endpoints, and cross-origin requests are never cached,
so offline mode cannot present cached API responses as live data. The service
worker updates its cache version when the entry asset graph changes.

Offline mode requires at least one successful online load to cache the app.
Previously saved browser data may be displayed offline; live updates and cloud
saves require connectivity. Admin edits made offline are only in that browser's
local storage and are **not queued or automatically synchronized**. Reconnect
and check the live data before making further changes. This static PWA improves
resilience but cannot guarantee 24/7 availability or replace Supabase uptime.

Vercel's global CDN serves the static Vite output; `vercel.json` gives hashed
`/assets/` files a one-year immutable cache policy while keeping the app shell
and service worker revalidatable. Cloudflare Pages reads `public/_headers` for
the corresponding asset and shell policies. Both platforms provide edge
delivery/compression automatically; keep API/database traffic uncached. For
availability, monitor both the hosting deployment and Supabase project status.

## Configure Supabase

1. Create a Supabase project under your account.
2. In **SQL Editor**, run these migrations in timestamp order:
   [`supabase/migrations/20261029000000_app_state.sql`](./supabase/migrations/20261029000000_app_state.sql),
   [`supabase/migrations/20261029010000_harden_app_state_writes.sql`](./supabase/migrations/20261029010000_harden_app_state_writes.sql),
   [`supabase/migrations/20261116000000_enforce_admin_only_app_state_writes.sql`](./supabase/migrations/20261116000000_enforce_admin_only_app_state_writes.sql),
   [`supabase/migrations/20261116010000_restrict_app_state_to_admin_email.sql`](./supabase/migrations/20261116010000_restrict_app_state_to_admin_email.sql),
   [`supabase/migrations/20261122000000_repair_public_app_state_access.sql`](./supabase/migrations/20261122000000_repair_public_app_state_access.sql),
   [`supabase/migrations/20261125000000_secure_motm_ballots.sql`](./supabase/migrations/20261125000000_secure_motm_ballots.sql),
   [`supabase/migrations/20261126000000_motm_duel_and_device_ballots.sql`](./supabase/migrations/20261126000000_motm_duel_and_device_ballots.sql),
   [`supabase/migrations/20261127000000_allow_anonymous_device_motm_votes.sql`](./supabase/migrations/20261127000000_allow_anonymous_device_motm_votes.sql),
   [`supabase/migrations/20261202000000_weekly_match_availability.sql`](./supabase/migrations/20261202000000_weekly_match_availability.sql),
   [`supabase/migrations/20261202010000_weekly_availability_binary_votes.sql`](./supabase/migrations/20261202010000_weekly_availability_binary_votes.sql),
   [`supabase/migrations/20261204000000_weekly_availability_player_blocks.sql`](./supabase/migrations/20261204000000_weekly_availability_player_blocks.sql).
   The first creates a single shared state row table, an owner membership
   table, RLS policies, and enables Realtime. The later migrations explicitly
   revoke broad table grants and re-apply the allowlisted policies. The app
   state repair migration repairs missing/incomplete table columns and
   reinstates the intended policies: public clients can read only the
   `default` app state;
   writes additionally require the authenticated email to match
   `zhdana88@gmail.com` and the account UUID to be in `app_admins`. The MOTM
   first MOTM migration moves existing voter-to-candidate mappings into
   private ballot tables, removes them from the public app state, gives the server
   route exclusive table access, and schedules server-side expiration
   resolution every minute with Supabase's `pg_cron` extension. The follow-up
   MOTM migration adds the two-candidate duel and persistent browser-token
   ballot constraint. The weekly availability migration adds public read-only
   response rows, private per-device/player locks, validated sign-up RPCs, and
   Realtime updates without granting visitors write access to `app_state`. The
   binary-vote migration converts legacy “maybe” responses, and the player-block
   migration makes the submission RPC reject players blocked on their round.
3. In **Authentication → Providers → Email**, enable password sign-in and
   disable public sign-ups. In **Authentication → Users**, ensure the
   `zhdana88@gmail.com` user exists and has a password configured. If the
   account was previously magic-link-only, set its password through the
   trusted Supabase admin workflow or use password recovery once. Normal admin
   sign-ins then use the password directly; no magic-link email or auth
   redirect is involved.
4. After the `zhdana88@gmail.com` owner account exists, add its Supabase user
   UUID to the private admin allowlist using the SQL Editor:

   ```sql
   insert into public.app_admins (user_id)
   select id
   from auth.users
   where email = 'zhdana88@gmail.com'
   on conflict (user_id) do nothing;
   ```

   Check that exactly one row was added:

   ```sql
   select a.user_id, u.email
   from public.app_admins a
   join auth.users u on u.id = a.user_id;
   ```

   The allowlist stores the account UUID, and clients cannot add or change
   memberships. Keep only the UUID for `zhdana88@gmail.com` in this table for
   single-admin access. The app checks the signed-in email and membership
   before exposing admin controls and before cloud writes. PostgreSQL
   privileges and RLS independently enforce both conditions.
5. In **Project Settings → API**, copy the Project URL and the publishable key
   (or legacy anon key) into local `.env.local`:

   ```env
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-public-publishable-or-anon-key
   ```

6. Set the Supabase Auth **Site URL** to `https://rizbandy.vercel.app`. Password
   sign-in does not redirect through an email link; configure additional
   redirect URLs only if you separately enable password recovery or another
   redirect-based flow.
7. Start the app and sign in once as the allowlisted owner. If the cloud row is
   empty, that first admin session publishes the data currently stored in that
   browser's local storage. Check it before initializing if you have multiple
   local copies of the data.

Do not expose a Supabase service-role key in the browser or a `VITE_` variable.
The MOTM server route requires `SUPABASE_SERVICE_ROLE_KEY` to access private
ballots; set it only as a server-side secret on Vercel or Cloudflare Pages.

## Secret-ballot MOTM voting

The admin selects exactly two players from the winning team (or any match
participant if the match is tied) and can copy a match-specific Messenger URL
from the MOTM panel. Opening `/?motm=<matchId>` immediately displays the
head-to-head ballot; one tap on either nominee submits the vote. The 24-hour
window begins when voting opens or resets. The database enforces one ballot
per persistent browser token for the match and rejects votes outside the two
nominees. Public responses contain only aggregate counts, status, nominees,
remaining time, and the winner. Individual vote details are returned only
after the server verifies the allowlisted Super Admin session and membership.
Open voting pages refresh counts from Supabase Realtime and retain a
15-second polling fallback.

The browser token is persisted in local storage and a same-site cookie fallback;
the server stores a hash as the anonymous ballot identity and independently
enforces token uniqueness. This identifies a persistent browser profile, not
the physical handset: clearing its site data or using another browser can
create a new token. The browser also stores a local receipt to prevent an
accidental second tap. Ties
resolve using the ranking order captured when voting opens; the Super Admin can
override the result. Each MOTM win contributes one derived bonus point to that
player's monthly award calculation; match scores, the base WPI formula, and
financial records remain unchanged. The latest finalized MOTM winner is
spotlighted in the Home hero for up to seven days, and monthly standings show
the month-specific MOTM stars, adjusted monthly WPI, and total score. Home and
Rankings include month selectors and the POTM champion card. A Super Admin can
lock the current month's leader with “Crown Monthly Champion”; otherwise a
completed calendar month's top scorer is crowned automatically. POTM records
are saved in shared app state and listed on the winner's player profile.

Set `SUPABASE_SERVICE_ROLE_KEY` in the server environment alongside
`SUPABASE_URL` / `SUPABASE_ANON_KEY` (or the existing `VITE_` aliases). The
same-origin `/api/motm` handler is available through both `api/motm.ts` (Vercel) and
`functions/api/motm.ts` (Cloudflare Pages). Do not deploy the frontend voting
path until the MOTM migrations and server secret are configured. Weekly
availability can use the same server secret and existing `app_state` fallback
when its optional signup-table migration is absent.

## Weekly match availability and squad selection

The **بەشداری یاری** view focuses on one upcoming Tuesday round, normally
scheduled for 10–11 PM local time. Admins set the voting duration (six hours by
default) or an exact closing time; voting closes automatically at the configured
deadline and no later than 11 PM. A Kurdish Messenger invitation includes a shareable
`?availability=<round-id>` link. Players can search the roster, see player
photos, and choose only “من دێم” or “نایەم”. The attendee lists are numbered by
the timestamp of each player's current response. Responses are
validated against the shared player roster and deadline in PostgreSQL,
protected by a persistent browser token plus per-round player/device
uniqueness, and broadcast through Supabase Realtime. Device tokens are stored
in a private table; only player responses are publicly readable.

Admins can correct a response, reopen/close a round, select a balanced squad,
block or unblock players (with an optional reason), review recent
participation/rest suggestions and position coverage, explicitly
save the final player list, and copy its announcement. After a round closes,
they can reset the list to create a fresh Tuesday round; previous rounds remain
archived. The **بینینی لیستی
کۆتایی** action jumps to confirmed players, reserves/waiting players, and the
round's match/voting status. Applying an even list of 12–20 players creates the
existing 6v6 lineup with its configured substitutes and saves it through the
normal lineup/cloud state path. Round metadata and final lineups continue to
sync through shared `app_state`, with Realtime updates and polling as a
fallback. Blocked players are excluded from attendance, reserves, and final
lineups; both the Supabase RPC and `/api/motm` fallback reject their vote
submissions. Guest pages remain interactive while shared state loads and show
cached or initial data immediately.

The dedicated signup table/RPC is preferred when the weekly migrations are
installed. The binary-vote migration converts legacy “maybe” responses to
“not coming” and limits new responses to the two available choices. If the
signup table is unavailable (including PostgREST `PGRST205`), the existing
`/api/motm` server route stores responses and keyed device-lock hashes in the
existing shared `app_state` row, so no additional database table or migration
is needed. Admin reads use that same route when the optional signup table is
missing.
This server fallback uses the same Supabase server credentials already used by
the MOTM route. If neither remote path is reachable, the response is saved on
the current browser and clearly marked as not yet received by the admin.

## Cloudflare AI Gateway (Workers AI)

The optional AI endpoint routes a fixed Workers AI chat model through AI
Gateway. The browser calls the same-origin `/api/ai` endpoint; the server
verifies the Supabase session and checks `app_admins` before sending a request
to Cloudflare. No Cloudflare credential is sent to the browser. The AI helper
is available at `src/lib/aiGateway.ts`; import `askAI` in a UI feature when you
want to expose it.

See Cloudflare's [AI Gateway setup](https://developers.cloudflare.com/ai-gateway/get-started/),
[Workers AI routing](https://developers.cloudflare.com/ai-gateway/usage/providers/workersai/),
and [gateway authentication](https://developers.cloudflare.com/ai-gateway/configuration/authentication/)
docs, plus the [Vercel Functions](https://vercel.com/docs/functions) or
[Cloudflare Pages Functions](https://developers.cloudflare.com/pages/functions/)
docs for your deployment target.

1. In Cloudflare, create an AI Gateway and note its **Gateway ID** and account
   ID. This implementation uses Workers AI; the gateway is the observability,
   caching, and control layer, not a model by itself.
2. Create a Cloudflare API token with only the required account-level AI
   Gateway and Workers AI permissions. Do not use a global API key. Keep in
   mind Cloudflare documents AI Gateway Run permission as account-scoped,
   rather than restricted to one gateway.
3. Add these server values to local `.env.local` for local serverless testing:

   ```env
   CLOUDFLARE_ACCOUNT_ID=your-cloudflare-account-id
   CLOUDFLARE_AI_GATEWAY_ID=your-gateway-id
   CLOUDFLARE_API_TOKEN=your-cloudflare-api-token
   ```

   Continue to set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as
   described above. These two Supabase values are public client configuration;
   the Cloudflare token must never have a `VITE_` prefix.
4. For Vercel, the API adapter is `api/ai.ts`; add all three Cloudflare values
   under **Project → Settings → Environment Variables** for Preview/Production
   as appropriate. For Cloudflare Pages, the adapter is
   `functions/api/ai.ts`; add the same values under **Settings → Variables and
   Secrets**. Add the Supabase URL and anon/publishable key to the runtime
   environment too. Redeploy after changing variables.
5. Local frontend-only `bun run dev` does not run either serverless adapter.
   Use `vercel dev` when testing the Vercel adapter or Wrangler Pages
   development with the Pages Functions directory when testing Cloudflare.

The endpoint currently allows only users who are signed in and listed in
`public.app_admins`; other visitors receive 403. Prompt size and output length
are bounded and the model is selected server-side. Add platform-level rate
limits and monitor AI Gateway usage before enabling higher-volume use. This
endpoint is an optional integration and does not add an AI button or UI to the
app.

## GitHub and Vercel deployment

The workspace may not yet be a Git repository and there is no remote URL
configured. Create a repository under your own GitHub account, then run these
commands from the project directory, replacing the URL with your repository's
HTTPS or SSH URL:

```powershell
git init
git add .
git commit -m "Prepare Rizbandy for deployment"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPOSITORY.git
git push -u origin main
```

Before `git add`, confirm `.env.local` is not staged (`git status --short`); the
repository ignores `.env` and `.env.*` except `.env.example`.

1. Sign in to Vercel with the account you want to own the deployment.
2. Choose **Add New → Project**, import the repository from GitHub, and select
   the project root.
3. Use the Vite framework preset, build command `npm run build`, and output
   directory `dist`. Vercel can install dependencies with `npm install`.
4. Add these environment variables in Vercel project settings for Production
   (and Preview if you use it):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only; required by `/api/motm` for MOTM
     and the weekly availability `app_state` fallback; never prefix it with
     `VITE_`)
5. Deploy from the linked Git repository, or use the Vercel CLI after linking
   the project and adding its environment variables:

   ```powershell
   npx vercel link
   npx vercel --prod
   ```

   To add the server secret through the CLI, run
   `npx vercel env add SUPABASE_SERVICE_ROLE_KEY production` and paste it at
   the prompt. A normal `git push` to the connected production branch also
   triggers a deployment. Then add the resulting Vercel domain to Supabase's
   Site URL and allowed redirect URLs. Trigger a redeploy after changing
   Vercel environment variables; Vite embeds browser values at build time.
6. Push future commits to `main` for automatic production deployments. Pull
   requests/other branches can use Vercel Preview deployments.

### Final pre-deploy checklist

- [ ] Run `npm run typecheck` and `npm run build` successfully.
- [ ] Confirm `.env.local` and all real credentials are absent from Git; only
  the Supabase URL and public anon/publishable key belong in Vercel `VITE_`
  variables. Never add a service-role key.
- [ ] Apply all Supabase migrations, disable public sign-ups, and verify that
  only the intended owner UUID is in `app_admins`.
- [ ] The weekly signup table/RPC migration is recommended for the primary
  response store; if it is not installed, `/api/motm` uses the existing
  `app_state` row as a fallback. The fallback route requires the server-only
  `SUPABASE_SERVICE_ROLE_KEY` on Vercel; the direct table/RPC path uses the
  public Supabase client and its configured permissions.
- [ ] Test as a signed-out visitor that reads work and edits are unavailable;
  test as the owner that edits persist. RLS must reject writes by other users.
- [ ] Keep finance records and notes non-sensitive: the entire app-state row,
  including finance data, is intentionally publicly readable.
- [ ] Configure the Supabase production Site URL, redirect allowlist, and
  trusted SMTP; configure Preview URLs only if using preview sign-in.
- [ ] Set the two browser `VITE_SUPABASE_*` variables and server-only
  `SUPABASE_SERVICE_ROLE_KEY` for every environment you deploy, then redeploy
  after changing them.
- [ ] Verify the production URL on mobile and desktop, confirm browser security
  headers are present, and export a backup before the first live edit.

## Realtime and admin behavior

The app listens for changes to `public.app_state` and applies them without a
page refresh. Admin edits are debounced and written to Supabase; RLS rejects
writes from every account not listed in `app_admins`. Visitors have read-only
controls and receive database changes through Supabase Realtime.

The admin login is an emailed Supabase magic link, not a local password. The
user must already exist in Supabase Auth and their UUID must be allowlisted.
Do not enable public sign-ups. The browser hides/disables mutating controls and
guards app mutation handlers, but these client checks are usability controls;
the database grants and RLS policies are the security boundary. Do not add a
service-role key to the browser or a `VITE_` variable.

The first admin login initializes an empty database from that browser's saved
state. Back up or review that data first. Keep regular exports as a backup;
this is a lightweight single-row data model, suitable for this app's current
scale, not a replacement for a normalized database if its data volume or
concurrency grows substantially.
