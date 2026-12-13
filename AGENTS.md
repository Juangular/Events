# Agent Instructions

## Skills: required workflow for every change

- Juan explicitly wants all skills genuinely related to each requested change to be considered and applied. Before implementing, read the local inventory and selection guide in `docs/skills-guide.md`, compare the request and affected files with each skill's scope, then read the applicable `SKILL.md` instructions and relevant references. Do not choose skills by name or keywords alone.
- Combine complementary skills: UI changes require design, UX, accessibility, and React guidance; copy changes also require copywriting; database or security changes need their own specialist skills. Apply every relevant skill, not just the first match. Do not run unrelated workflows or change unrelated systems just because a skill is installed.
- Reuse skills already loaded in the current conversation. If local and global versions differ, prefer the project's local instructions when the runtime supports them and record which instructions were used; do not silently update either installation.
- Briefly identify the skills used and the decisions or checks they contributed. When skills disagree, follow the user's explicit scope, project constraints, and higher-priority instructions. If Juan delegates design decisions, do not reopen already-settled preferences.
- Revisit applicability when scope changes. Keep `docs/skills-guide.md` synchronized when local skills are added or removed. Extra globally available skills may supplement the local set, but must not be presented as installed in the project.

## Project

- Plan Lima is a single React + TypeScript + Vite frontend; there is no monorepo or backend application.
- `src/App.tsx` owns the page UI, filters, mobile menu, event cards, and event detail modal.
- `src/lib/events.ts` is the data boundary: it queries Supabase, validates rows, maps database names to `EventItem`, and uses `src/data.ts` only as a development fallback.
- `src/lib/event-images.ts` preserves `image_url` when present; otherwise it matches category-scoped title keywords (case/accent insensitive), then falls back to the category image. Cards and modals share an error fallback from the original image to the title image to the category image, without retry loops. Verify image selection with `node --test scripts/test-event-images.mjs` (Node 24+).
- `src/lib/supabase.ts` creates the client from `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; never use or expose a `service_role` key.
- `supabase/schema.sql` is the database source of truth. Public reads are restricted by RLS to published, free events in Lima and Callao; the frontend fetches only events overlapping the selected month, separates available and past events by date, and has no public admin panel. Apply the updated schema to enable Callao reads in an existing database.
- `pipeline/` is a standalone Node + TypeScript ingestion tool (own `package.json`) that collects free Lima and Callao events from public sources and writes them to `events` with the `service_role` key; it never runs in the browser. It uses Playwright/Chromium only as a fallback for sources behind anti-bot challenges; official sources must keep working if that fallback fails.

## Commands

- Install dependencies with `npm install`.
- Start local development with `npm run dev`.
- Verify changes with `npm run build`; this runs TypeScript project checking before Vite builds.
- Preview the production build with `npm run preview`.
- There are no test or lint scripts in `package.json`; do not assume they exist.
- Pipeline commands run inside `pipeline/`: `npm install`, `npm run typecheck`, `npm run ingest:dry` (prints candidates, writes nothing), `npm run ingest` (writes to Supabase; requires `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`).

## Environment And Build

- Copy `.env.example` to `.env.local` for local Supabase-backed development.
- `VITE_SITE_URL` is used by `scripts/generate-seo.mjs` during `prebuild` to write `public/sitemap.xml` and the sitemap entry in `public/robots.txt`.
- Without `VITE_SITE_URL`, the build succeeds but warns and writes robots.txt without a sitemap.
- Development can use local fallback events when Supabase variables are absent; production intentionally throws instead of publishing demo data.
- `.env.local` and `dist/` are ignored. Do not commit secrets or generated build output.
- The pipeline reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from its environment only. Publication is always automatic for valid candidates; the historical `PUBLISH_MODE` variable and `automation_settings.publish_mode` setting no longer control ingestion. Keep the `service_role` key in GitHub Actions secrets, never in the repo, Vercel, or `.env.local`.

## Data Changes

- Run the complete `supabase/schema.sql` in the Supabase SQL Editor when applying schema, RLS, index, or trigger changes.
- Keep event data aligned with the schema constraints and the frontend validation in `src/lib/events.ts`; published records must be genuinely free, current, Lima or Callao events with a working public URL from the organizer or a configured source. Preserve provenance: an aggregator must not be described as the organizer's official announcement.
- Verify RLS and real event loading in an incognito window before deployment.
- Automated rows use `origin = 'auto'`, `source_key`, and a unique `fingerprint`; do not edit those columns manually unless fixing bad data, and never change `origin` on hand-entered events.
- Juan requests direct publication for all future valid ingestions, with no review mode or per-source draft exception. `core/publication.ts` returns only `published` or `rejected`: invalid dates, costs, locations outside Lima/Callao, missing registration links, inferred dates/hours and ambiguous schedules are rejected instead of stored as new drafts. Explicit activity dates contradicting structured dates use `schedule:conflicting_dates`. Do not invent missing data to publish a record. Keep duplicate detection and record per-source counts/errors in `sync_runs`.
- Source adapters live in `pipeline/src/sources/`; one file per source. Quality gates (free, Lima/Callao, dates, URLs) live in `pipeline/src/core/gates.ts` and must stay strict. The legacy `findLimaDistrict`/`isLimaDistrict` helpers cover both areas; `eventDepartment` preserves Callao in database rows. Public event queries and duplicate detection page through results rather than silently truncating at the API default limit.
- Additional adapters include `gran-teatro-nacional`, `entrada-libre`, `mall-del-sur`, `plaza-norte`, `running4peru`, `vamos-eventos`, `real-plaza`, and `agenda-pucp`. All use the same automatic publication policy. Real Plaza reads the seven Lima `planes-felices` pages and maps only explicit scheduler occurrences from the embedded RSC `events` data; purchase-conditioned promotions and unverified admission are rejected. Agenda PUCP accepts only single-date, single-location fichas with an explicit organizer. Keep the captured response excerpts in `pipeline/src/sources/fixtures/` synchronized with parser tests. Never invent missing registration links, treat a purchase-conditioned promotion as free, or expand a monthly range into daily events without an explicit schedule. Adapters report factual uncertainties through `qualityIssues`; a legacy review flag is not a publication veto.
- `core/category.ts` classifies the event title first, using source taxonomy as fallback. Generic words such as `feria` must not imply Gastronomía; books and literature are Cultura, technology workshops are Tecnología, and sport classes are Deportes. Do not let venue names or incidental description words override the actual event subject. Changes need regression cases in `core/category.test.ts`.
- Events default to Spanish alphabetical name order. `src/lib/event-sort.ts` owns name/date/category/district sorting, applied before pagination. The Ordenar por select replaces the old Modality filter; modality still appears on cards and details. Verify with `node --test scripts/test-event-sort.mjs`.
- `src/lib/event-groups.ts` groups functions of the same source page, title and venue into one card, keeping their explicit dates and times in `occurrences`. Apply month/state/category/district/search filters before grouping, then sort and paginate cards. Do not invent a continuous date range or delete recurring functions from the database. Distinct publications, venues and registration destinations stay separate. Verify with `node --test scripts/test-event-groups.mjs`. This supersedes Juan's earlier preference for one card per function.
- Run `npm test` and `npm run typecheck` inside `pipeline/` for source changes. `core/source-page.ts` bounds crawls and validates discovered same-origin links; `core/mall-events.ts` shares parsing and explicit weekly schedules for the two malls. Running4Peru uses a 90-day horizon and a 10-second request delay. `PLAYWRIGHT_CHANNEL=chrome` is an optional local browser override; CI installs bundled Chromium.

## Deployment

- Vercel uses `npm run build` and `dist` as the output directory; configure `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_SITE_URL` for the deployment environment.
- Do not add a public write path, authentication, or an admin dashboard without an explicit product requirement and an accompanying security design.
- `.github/workflows/ingest-events.yml` runs the cloud sources daily at 06:00 America/Lima, excluding the malls. `.github/workflows/test-local-malls.yml` runs Mall del Sur and Plaza Norte on the dedicated Mac runner at 22:00 America/Lima (03:00 UTC), or manually by the repository owner on main. Both use the same server-side pipeline and GitHub secrets; never add ingestion endpoints to the frontend. The Mac runner is a user LaunchAgent and requires an active login, internet and an awake Mac.
- `core/duplicates.ts` keeps fingerprints for separate functions and also recognizes ongoing copies with the same title, place, source URL and effective end date when at least one row spans several days. A shifting start date must not create a new record daily. `repair-duplicates.ts` previews by default; `--apply` archives only published, free automatic duplicates as inactive, preserving their original IDs, fingerprints and raw provenance. Never collapse verified single-day functions just because their titles match.
- Error reporting is part of `pipeline/src/index.ts`: it writes a per-source summary to `GITHUB_STEP_SUMMARY` and exits non-zero when a source has errors, so GitHub notifies only on failures. `KNOWN_OUTAGE_SOURCES` (currently `eventbrite`, blocked by its WAF from CI) downgrades known permanent outages to a visible-but-silent summary. Zero new events is a success, never an error. Source structure mismatches must throw so they surface as errors.
