# AI website builder: local workflow handoff (2026-12-19)

Branch `site-builder-local` in an isolated copy. **Provisional:** built on the kit's historical `reference/Flare/backend`,
because no current backend checkout was available. Reconcile with the real checkout before any release.
Nothing was deployed, no credentials were used, no money was spent, no existing database was touched, nothing was published.

**The live site is unchanged.** `driftai.pages.dev` still runs the local template chat (`frontend/src/siteChat.ts`), which
matches keywords to fixed templates and has no AI. Everything below exists only in this copy and is switched off by default.
An unfamiliar business gets a real site only in provider mode, which needs the owner steps listed under "To make it live".

## Status

| Area | Status | Evidence |
|---|---|---|
| Local templates (existing chat) | **Verified unchanged** | 26 original frontend tests pass; `TemplateStudio.tsx` gains only a flag-gated, lazy entry point inside its own error boundary |
| Fixture builder (recorded responses) | **Verified locally** | 139 tests on SQLite + browser demo (`evidence/`). It answers only recorded messages and says so for anything else |
| Durable saving | **Verified locally** on SQLite and a disposable PostgreSQL 17 cluster | 7 PostgreSQL tests: migrations, provider-mode flow, spend limit, one active job per project, concurrent claims, concurrent submits, daily limit across projects |
| Real AI (Anthropic adapter) | **Untested live** | 26 adapter tests against a fake transport only. Unverified until a separately authorized request succeeds |
| Publishing | **Not built** (by design) | No publish route exists, `published` is always `false`, and a direct instruction to publish is refused with a clear reply |
| React builder UI (`SiteBuilder.tsx`) | **Unverified in a real build** | No `node_modules`, so no `tsc` or `vite build`. Syntax-checked, and type-checked against stand-in React types, with a TypeScript 6.0 already on the machine. Its logic lives in the tested `client.ts` / `conversation.ts`; the demo page runs that same code |
| Site design range (renderer `drift-static-4`) | **Verified locally** | 13 colour schemes, 3 type systems, 12 artworks; every theme and hero layout is rendered and passes the page check; contrast asserted for every scheme. Sample pages: `scripts/site_gallery.py`, screenshots 14–17 |
| Working parts: price estimator, priced menu, tabs, moving strip | **Verified locally** | 56 tests; estimator totals checked by clicking in the built-in browser (screenshots 19–20). No script, no form, nothing fetched. Not yet produced by the real model |
| Photo uploads on generated sites | **Verified locally** with the stand-in model | 62 tests in `backend/tests/sites/test_photos.py`, 12 in `frontend/qa/photos.test.mjs`; upload, first page, gallery, direct placement, taking off, removing and reload checked by hand in the built-in browser (screenshots 21–25). Not verified: a real model placing photos, the React tray in a real build, Safari and Firefox, migration `0002` on PostgreSQL |
| Build screen, then live preview | **Verified in the local demo page** (Chromium) | Screenshots 12–13. The same code in `SiteBuilder.tsx` is unverified in a real build, like the rest of the React UI |
| Advisors answering through a model | **Verified with a stand-in model only** | 25 tests in `backend/tests/test_advisor_conversation.py`. No live call was made; `backend/llm.py`'s SDK call has not been executed here (`anthropic` is not installed) |
| Google session in the site router | **Untested** | `google-auth` is not installed locally; tests use a signed test session |

Acceptance rows from the brief:

| Row | Result |
|---|---|
| Unfamiliar business, compound edit, context, exact text | Pass in fixture mode for the recorded businesses (tests + demo). With a real model: untested |
| Recovery, stop and retry | Pass (tests + demo): cancel, refusal, invalid output, crash, lease loss and deadline all leave the last good version in place |
| Authorization | Pass (16 tests + a second user in the browser: 0 projects, 404 on 11 probes) |
| Model and storage | Pass against a fake transport and local databases. Live: untested |
| Browser | **Partial.** Chromium only, desktop and 390 px. Not run: WebKit, 320 / 768 / 1440 px, keyboard-only and screen-reader passes |
| Regression | Pass: 26 original frontend tests; 234 of 235 collectable older backend tests (now 259 of 260 with the 25 advisor tests) (the one failure and `test_api.py` both need the missing `httpx2`) |
| Provider proof | **Not done.** Needs separate approval |

## Discrepancies found in the checkout

1. Only the historical Flare backend exists here; production may differ. Everything is additive (`backend/sites/`) plus three lines in `main.py`.
2. `backend/tests/test_api.py` cannot be collected: it imports `httpx2`, which is not installed and not in `requirements-dev.txt`. One test in `test_calendar_security.py` imports from it and fails for the same reason. Both were left as they are and are reported (`evidence/test-results/backend-legacy-*.junit.xml`).
3. `frontend/` has no `node_modules`; `npm run build` (tsc + vite) could not run.
4. The Pages proxy (`frontend/functions/api/[[path]].js`) answers OPTIONS permissively and sends `access-control-allow-origin: *` on errors, and its upstream is fixed to the production Fly app. The site routes enforce Origin, CSRF and session themselves; the proxy was not changed and was not used.
5. The legacy `optional_owner` accepts writes with no Origin; the site router requires an exact Origin on every write.
6. `llm.py` picks a provider from ambient environment and enables a fallback beta; the site builder does not reuse it (no fallbacks, pinned model, no hidden retries).
7. The Dockerfile runs only uvicorn; the builder needs a second, supervised worker process (`python -m sites.worker`).
8. Postgres pooling (`psycopg_pool`) is not installed; the store opens short connections per transaction.

## What was added

- `backend/sites/` — router (`/api/sites/v1`), service (jobs, leases, fencing, idempotency, versions, restore, delete and purge), typed document and operations, trusted renderer and artifact checker, identity (session cookie, CSRF), worker, fixture and Anthropic adapters, migration template.
- `backend/tests/sites/` — 290 tests (7 need PostgreSQL binaries and are skipped, not passed, without them).
- `frontend/src/sites/` — `client.ts`, `conversation.ts` (tested in Node), `useSiteConversation.ts`, `SiteBuilder.tsx`, `SiteBoundary.tsx`, `site-builder.css`.
- `frontend/qa/sites.test.mjs` — 17 tests.
- `scripts/site_dev.py`, `scripts/site_dev_demo.html`, `scripts/site_dev_demo.js` — local fixture run.
- `scripts/site_live_smoke.py` — owner-run live test of the real provider (see below).
- `scripts/site_gallery.py` — renders five hand-written sample sites through the real renderer and page check, to see the design range. No model, no server.
- `scripts/advisors_live_check.py` — owner-run check that each of the eight advisors answers through the real model (see below).
- Modified: `backend/main.py` (+3 lines: include the router), `backend/requirements.txt` (+3 lines: `httpx`), `frontend/src/TemplateStudio.tsx` (+7 / −1, flag-gated).

What the chat client does: asks for explicit agreement before a first project is created; on reload restores the saved draft, its
messages and a job still running; never creates a project until the saved drafts have been read; shows a version only after its
bytes match the stored SHA-256, in an iframe with every sandbox restriction; holds back a change while an older version is on
screen and shows the latest first; reuses one request key for a message whose outcome is unknown; offers Restore, Export and Delete.

## Second pass (2026-12-19): design range, build screen, advisors

**Generated sites no longer share one look.** The model still never writes markup. It chooses from a wider, described set, and
the renderer (`drift-static-2`) turns each choice into a visibly different page:

- 13 colour schemes (6 new: forest, butter, rose, ink, ocean, ember), each with a derived band, panel and fill tone. Tests assert
  4.5:1 for text on every background it can sit on.
- Three type systems rather than three font names: serif has a centred masthead and light headings, sans has heavy headings with
  an accent rule, mono has dashed rules and smaller headings.
- Hero layouts are different compositions (words beside a picture, an emblem above the words, a headline across the page). Text,
  group, FAQ (native open and close, no script), gallery, contact and call-to-action sections each have their own treatment.
- 12 artworks (6 new: leaf, cup, wave, peak, spark, book), drawn with a soft fill plus line work. They are simple shapes drawn in
  code, not illustrations or photographs; the brief allows only trusted inline artwork and no remote files.
- The model's instructions now describe what every choice looks like and tell it to choose for the business, vary neighbouring
  sections, keep section headings short (they are the navigation) and write words only that business could use.
- Versions already stored keep the bytes they were built with; only new versions use the new renderer.

**Build screen.** While a first page is being made the preview shows an outline of a page filling in, with four steps (reading,
writing, building, checking). When an existing page is being changed it stays visible with a thin progress strip, and the build
screen covers it only once a new page is actually being built. The finished page fades in. Motion is off under reduced motion.

**Advisors.** The eight advisors were already wired to a model, but canned replies answered most questions before the model was
asked, and the model saw no earlier messages. Now, for a signed-in owner on a server with a provider key:

- Open questions, follow-ups ("Why?") and "what about..." questions go to the advisor's model with its own role prompt.
- The last six chat lines are sent (the server accepts eight), redacted like every other text, and marked untrusted.
- Unchanged: guests and servers with no key get the rule-based answers and never cause a paid call; greetings, off-topic
  questions and what-if calculations never call the model; every model reply is rejected and replaced by the rule-based answer if
  it contains a number that was not supplied or claims to have taken an action.

Check the advisors against the real model (owner-run, about $1.06 worst case at the default model's list price):

```bash
python3 scripts/advisors_live_check.py
```

It prints the plan and cost and sends nothing until it is re-run with `--confirm-spend`. It needs `ANTHROPIC_API_KEY` exported in
that terminal and the `anthropic` package installed. It has not been run.

## Run it

Needs a Python with the packages in `backend/requirements.txt` and `backend/requirements-dev.txt` (run here on 3.14; the
PostgreSQL tests also need the `initdb` / `pg_ctl` binaries and are skipped without them), and Node 22.18 or newer (run here on 24),
which runs the `.ts` helpers directly. Use whichever `python3` has those packages.

```bash
cd backend && python3 -m pytest -q tests/sites
```
```bash
cd frontend && node --test qa/*.test.mjs
```
```bash
python3 scripts/site_dev.py --reset
```
Then open http://127.0.0.1:8787/, press **Sign in as test user A**, tick the agreement box, and send
"Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."
Recorded follow-ups: "Make it midnight blue and change only the headline to Clear skies start with clear optics.",
"What evidence did you use?", "Keep those constraints and add a FAQ", "Move the section" (asks which), "Publish it" (refused).
Append `[fixture:slow]` to try Stop, or `[fixture:refusal]`, `[fixture:flaky]`, `[fixture:invalid-op]` for failures.
Any other message gets "Test mode has no recorded response for that message, so nothing changed." That is the fixture being honest, not a fault.
The run binds to 127.0.0.1 only, refuses hosted runtimes, keeps its database in `.site-dev/` (gitignored), and stops its worker
when it exits or receives SIGINT or SIGTERM (a hard kill of the runner leaves the worker to be stopped by hand).

## Configuration (names only)

Builder: `SITE_BUILDER_MODE` (off | fixture | provider; default off), `SITE_DATABASE_URL`, `SITE_ALLOWED_ORIGINS`, `SITE_CSRF_SECRET`,
`SITE_RETENTION_DAYS`, `SITE_USER_DAILY_LIMIT`, `SITE_MAX_QUEUE_DEPTH`, `SITE_MAX_VERSIONS`, `SITE_JOB_DEADLINE_SECONDS`,
`SITE_LEASE_SECONDS`, `SITE_HEARTBEAT_SECONDS`, `SITE_MAX_CONTEXT_TOKENS`, `SITE_FIXTURE_LOCAL_ONLY`.
Provider: `SITE_PROVIDER`, `SITE_MODEL`, `SITE_ALLOWED_MODELS`, `SITE_PROVIDER_API_KEY` (worker only; never a `VITE_` variable),
`SITE_PROVIDER_API_VERSION`, `SITE_DAILY_SPEND_LIMIT`, `SITE_MAX_OUTPUT_TOKENS`, `SITE_PRICE_INPUT_MICROS_PER_MTOK`, `SITE_PRICE_OUTPUT_MICROS_PER_MTOK`.
Off by design: `SITE_PUBLISH_ENABLED`, `SITE_REFERENCE_FETCH_ENABLED`, `SITE_BACKGROUND_ENABLED` (setting any of them disables the builder).
Frontend: `VITE_SITE_BUILDER_ENABLED` (default off; read when the frontend is built).

- `SITE_DAILY_SPEND_LIMIT` and the two price settings are whole numbers of millionths of the billing currency unit.
- `SITE_MODEL` must be exactly the model id the provider echoes back; a response naming any other model is treated as a failure.
- `SITE_LEASE_SECONDS` must be at least twice `SITE_HEARTBEAT_SECONDS`.
- Settings are read when each process starts. A setting that is missing or wrong is reported by `GET /api/sites/v1/capabilities` as a reason code (for example `spend_limit_unset`, `lease_shorter_than_two_heartbeats`) and the builder accepts no work.
- Provider mode refuses to accept work while the key, model allowlist, spend limit, output limit or prices are unset, or the database is not PostgreSQL.

## To make it live (owner decisions; none of this was done)

1. Reconcile `backend/sites/` and the three-line `main.py` change with the real backend checkout.
2. Review and apply the migrations (`backend/sites/migrations/0001_site_schema.sql.tmpl`, then `0002_site_photos.sql.tmpl`) to an empty schema on PostgreSQL. `0002` only adds the `site_photos` table and a version row. Without it the builder still works and the photo routes answer 503 `photos_unavailable`.
3. Approve a provider key, a model, prices and a daily spend limit, and run one live smoke test (next section). Until that request succeeds, the adapter is unverified.
4. Run the worker (`python -m sites.worker`) as a second supervised process next to the API.
5. Run `npm ci && npm run build` with `VITE_SITE_BUILDER_ENABLED=true`, then check the React builder in Chromium and WebKit at 320, 390, 768 and 1440 px.
6. Confirm the Pages proxy forwards the `__Host-drift-session` cookie and the `Origin` header to `/api/sites/v1`.

## Live smoke test (owner-run, spends real money)

`scripts/site_live_smoke.py` sends one or more messages through the real route, queue, worker and Anthropic adapter, on a
throwaway PostgreSQL cluster that is deleted afterwards. The owner exports `SITE_PROVIDER_API_KEY` in their own terminal and
supplies the prices; the key is never printed or written. Without `--confirm-spend` it prints the plan and the most it could
cost and sends nothing. `--spend-limit-usd` (default 1.00) is enforced by the service's own ledger before each request.

```bash
python3 scripts/site_live_smoke.py --fake --price-in-usd 4 --price-out-usd 20 "Design a website for a traveling telescope repair workshop."
```
```bash
python3 scripts/site_live_smoke.py --price-in-usd 4 --price-out-usd 20 --confirm-spend "Make me a website whose whole purpose is to sell plants"
```
The first line is a no-cost rehearsal against a stand-in provider (verified here). The second is the real request and **has not
been run**. It prints the HTTP status, request id, echoed model, stop reason and token counts, and for a refused request the
provider's error type and the start of its message. The page and a report without the key or message text go to `.site-dev/live/`.
The prices in the example are the published Claude Opus 5.5 rates as of 2026-11-03; check the pricing page before relying on them.

## Unverified dependencies (need separate approval)

- A live Anthropic request: model id, `anthropic-version` value, structured-output schema acceptance (the schema is translated to the documented subset and a test holds it inside the documented limits, but a root-level `anyOf` and "too complex" rejections are only knowable live), usage fields, and prices.
- Google session verification inside the site router, and the Pages proxy forwarding `__Host-drift-session` to the site routes.
- `tsc` / `vite build` of the frontend with the real React types, and the React builder in a real browser.
- A supervised worker in the deployment, and PostgreSQL migration review by the owner (never run against an existing database by this work).

## Review before this commit

Two independent reviews were run on the first version and every confirmed finding was fixed, each with a regression test
(`backend/tests/sites/test_hardening.py`, `test_postgres.py`, `frontend/qa/sites.test.mjs`):

- The schema sent to the provider dropped three required properties (`title`, `description`); every request would have been rejected.
- A change the summary writer had no words for crashed the worker; any unexpected error now fails that one job as `internal_error` and the worker carries on.
- Session checks and database work ran on the server's event loop; they now run in the thread pool.
- The per-user daily limit could be exceeded by parallel requests on different projects (PostgreSQL); a second worker could take a job that was only waiting to retry; a long job made the worker look absent.
- Restore skipped the readiness check; a deadline was reported as "Stopped"; NUL characters, unpaired surrogates and a non-ASCII CSRF token caused 500 / 503 instead of 422 / 403; "we publish books" was refused as a publish instruction.
- Client: a failed reload could create a second project and hide the saved one; edits could apply to a version other than the one on screen; a resend after an unknown outcome could run twice; the builder could take the page down if its chunk failed to load; two type errors would have failed the production build; the retention notice promised deletion with no way to do it.

## Third pass (2026-12-19): advisor characters

The eight advisors were 512 px pictures with a wide empty border, so they blurred at the larger sizes the app shows them at.
They are now drawn in code (`frontend/src/botArt.ts`): the same eight characters, sharp at any size, with no image files to load.

- Each drawing is fixed markup from that one file. It uses gradients only: no filters, no pictures, nothing fetched.
- The parts move (`frontend/src/bot-avatar.css`): everyone blinks on their own beat, large ones float, and hovering or tabbing to
  a button gives a short hop plus one move per character (bow tie, beret, ears, monocle, a glint across dark lenses, and the
  yellow one opens its eyes). Pressing squashes them. The advisor waiting on an answer looks up and sways.
- Eyes and glasses turn toward the pointer (`frontend/src/botLook.ts`, one listener for the whole page). This is off on touch
  screens, and all movement is off when the visitor asks for reduced motion.
- A colour picked in the appearance screen now repaints the body directly and leaves the glasses, hat and bow tie black.
- The old `frontend/src/bot-characters/*.webp` files are deleted. They are still in git history.
- Check them without building the app: `node scripts/bot_gallery.mjs`, then open `.site-dev/bots.html`.
- 9 new frontend tests (`frontend/qa/bots.test.mjs`), 53 frontend tests in total, all passing.

Not verified: the drawings inside the real app (no `node_modules` here, so no `tsc` or `vite build`), and any browser other
than the built-in Chromium preview. The drawings are my redraw of the pictures, not the designer's original 3D renders.

## Fourth pass (2026-12-19): parts a visitor can use

The reference the owner pointed at has a working price calculator. Drafts could only be read. The renderer is now `drift-static-3`
and the model can choose four more parts. All of them work in the exported file with **no script**, so the page's rule that
nothing may run is unchanged (`default-src 'none'`, no `script-src`).

- **Price estimator** (`kind: "estimator"`): one to three questions, each "pick one" or "tick any", every option with a
  whole-number amount. The page shows a running total. How: each ticked option adds its amount to a CSS counter
  (`#option:checked{counter-increment:est 60}`) and the total prints that counter. The renderer writes those rules from
  validated ids and integers; the model never writes CSS.
- **Priced menu** (`kind: "menu"`): title, one line, price, with dotted leaders; two columns when there are more than four.
- **Tabs** (group `layout: "tabs"`): radio buttons and sibling rules by position. Print and unstyled readers get every panel.
- **Strip** (`kind: "strip"`): one moving line of short phrases. Repeats are hidden from assistive technology; it stands still
  under reduced motion; it is left out of the navigation.
- **Finish**: sticky translucent header for the sans and mono type systems, a soft colour wash behind split and centred heroes,
  arrows on buttons, card and artwork hover, a footer with the page description and links, and a scroll reveal.
  All movement sits inside `prefers-reduced-motion: no-preference`; the first screen slides but never fades, so it is
  readable where animation frames do not run.

Rules that keep prices honest:

- A price is text for every existing check. "No prices" refuses a menu or estimator. An amount the user's own messages did
  not contain is refused as ungrounded (tested with one wrong amount out of six).
- The page check now compares every price element exactly and in order (`price_mismatch`), and the set of counter rules
  against the document (`estimate_mismatch`). Substring matching alone missed "$9" changed to "$8" beside a "$95".
- The only form controls allowed are radio buttons and checkboxes with an id and no value. `<form>`, `<button>`,
  `<select>`, text fields and `value` are still refused.
- New operation `setAmount` changes one amount; `replaceText` gained the fields `price`, `note` and `total`.
- Tabs need two items and a pick-one question needs two options (`thin_tabs`, `thin_choice`).

Files: `backend/sites/contracts.py`, both `BuilderTurn.schema.json` copies, `document.py`, `renderer.py`, `checks.py`,
`context.py` (model instructions), `orchestrator.py` (reply wording), `providers/fixture.py` and
`fixtures/telescope-07-estimator.json` (two recorded test answers), `tests/sites/test_working_parts.py`, `scripts/site_gallery.py`
(fifth sample, a bakery). Test-mode messages: "Add a price calculator …" with the four amounts, then "Change collimation to $70."

Not verified: the real model choosing these parts (no model call has been made), Safari and Firefox, a screen reader
announcing the changing total.

## Fifth pass (2026-12-19): the owner's own photos

Generated sites could only show line drawings. The owner can now add their own photos to a draft and the page shows them.
The renderer is `drift-static-4`.

How it works:

- **In the builder** a Photos button opens a panel. Choosing a picture shrinks it in the browser (longest side 1600 px, about
  320 KB, re-encoded as JPEG, which also drops camera data such as location). A short description is required; it becomes the
  picture's alt text on the page.
- **On the server** only JPEG is accepted. The file is rewritten piece by piece so nothing but picture data is kept, checked for
  size (32 to 4096 px a side, 400 KB), and stored once per draft in a new `site_photos` table. Limits: 8 photos per draft,
  24 ever stored per draft, descriptions up to 120 characters.
- **On the page** photos are embedded in the single HTML file as `data:` images, so the page still loads nothing from anywhere.
  The page's content rule gains `img-src data:` only when the page shows a photo. The page check refuses any image that is not
  one of the draft's own photos, byte for byte.
- **The model never sees a picture and never writes an address.** It gets a list of `photo_1`, `photo_2`, … with each
  description and shape (wide, tall, square) and may place one at the top of the page, beside a text section, or in a gallery.
  An id that is not in the draft is refused and nothing changes.
- **Placing by hand** needs no model: each photo in the panel has a menu of places ("Top of the page", "Beside …", gallery
  slots) and "Take off". That is a direct edit, checked like any other change, with zero spend reserved.
- **Removing**: a photo that is on the current page cannot be removed (409 `photo_in_use`); take it off first. A photo that was
  never used is deleted outright. One that an older version shows is hidden from the list but kept so that version can still be
  opened and restored. Deleting the draft deletes its photos.

Files: `backend/sites/photos.py` (new), `migrations/0002_site_photos.sql.tmpl` (new), `repository.py`, `service.py`, `router.py`,
`contracts.py`, both `BuilderTurn.schema.json` copies, `document.py`, `renderer.py`, `checks.py`, `orchestrator.py`,
`context.py`, `providers/fixture.py`, `tests/sites/test_photos.py` and `tests/sites/photos/` (six small synthetic pictures drawn
by a script, no real photographs); `frontend/src/sites/photo.ts`, `photoText.ts`, `PhotoTray.tsx` (new), `client.ts`,
`conversation.ts`, `SiteBuilder.tsx`, `site-builder.css`, `frontend/qa/photos.test.mjs`; `scripts/site_dev*`.

The agreement text shown before a first draft now mentions photos ("…Photos I add are stored on Drift's server; the AI provider
gets my description of each photo, never the photo."). `CONSENT_VERSION` is still `2026-12`; **the owner should decide whether
the changed wording needs a new version** so that people who agreed earlier are asked again.

Not verified: a real model choosing where photos go (no model call has been made); the React panel (`PhotoTray.tsx`) in a real
build, since `node_modules` is absent (it type-checks against stand-in React types, and the demo page runs the same logic);
Safari and Firefox; migration `0002` on PostgreSQL (the PostgreSQL tests are skipped without a test database); HEIC pictures
(the browser must be able to open the file; iPhones normally hand a web page a JPEG); screen-reader announcement of the panel.

## Known limits

- One draft per account is shown (the most recently changed); there is no project list.
- To continue from an older version you restore it; "start a separate copy" from the brief is not built.
- When a project is purged its usage rows go with it; a purge that removes unreconciled usage rows is logged (ids and counts only).
- Screenshots 01–09 predate the agreement tick-box and the Delete button; 10–11 show the final page. 01–11 show pages from the first renderer; 12–17 show the current one.
- Generated sites show photographs only when the owner uploads them (fifth pass); there is still no stock picture library and no web fonts, because the brief allows no remote loads. A page with eight photos can reach about 4 MB, since the photos travel inside the HTML file.
- Photos cannot be cropped, reordered within a gallery by dragging, or re-described after upload; remove and add again.
- Generated sites have no enquiry or booking form. A form needs somewhere to send to, and the brief rules out sending anything from a draft. The estimator ends in a link to a section of the page.
- Estimator amounts are whole numbers up to 99999 and the total has no thousands separator, because the page adds them with CSS counters.
- The scroll reveal needs a browser with scroll-driven animations (Chromium, recent Safari); elsewhere sections simply appear.
- Test mode still answers only its recorded messages; the wider design range is exercised by the model, the tests and `scripts/site_gallery.py`.

## Roll back

- Turn it off: leave `SITE_BUILDER_MODE` unset (the default) and restart the backend processes. The capabilities route then reports `builder_off`, every other site route returns 503 (tested), the builder entry hides itself, and the local chat is unaffected. `VITE_SITE_BUILDER_ENABLED` is a build-time flag: leaving it unset and rebuilding removes the entry and its code from the bundle.
- Remove the code: `git revert` the commit, or `git checkout 627f12b -- backend/main.py backend/requirements.txt frontend/src/TemplateStudio.tsx` and delete `backend/sites/`, `backend/tests/sites/`, `frontend/src/sites/`, `frontend/qa/sites.test.mjs`, `frontend/qa/photos.test.mjs`, `scripts/site_dev*`, `SITE_BUILDER.md`, `evidence/`.
- Data: the schema lives in its own `site` schema (PostgreSQL) with no foreign keys into existing tables; dropping it after an owner-approved backup removes only builder data. To roll back photos alone: `DROP TABLE site.site_photos` and delete the version-2 row from `site.site_schema_version` (owner-run; drafts that show photos would then fail their hash check on read, so delete or re-save those first). The calendar SQLite is never opened.
