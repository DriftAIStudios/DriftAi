# Drift Intelligence — implementation and test report

## Update 2026-12-19 (late): home script, 100-test battery, budget fix

- **Bug fixed:** the token pre-check counted one token per byte, so every real site request (≈5,000 estimated vs a 4,096 context) would have been refused before reaching the model. It now estimates bytes ÷ 2 (still generous; WebLLM enforces the exact limit and its error maps to "narrow it down"). A regression test builds real create/edit prompts and checks they fit every model (create ≈ 3,300, edit ≈ 3,000 tokens including output).
- **Better websites:** the prompt now asks for 4–7 tailored sections, concrete offers, real customer questions, specific wording, varied layouts, and one short question when a request is vague. Palettes grew from 4 to 8 (forest, rose, ink, ember added).
- **Battery:** 100 tests per model (48 sites across 12 businesses, 16 headline-only edits, 12 questions, 8 vague requests, 8 out-of-scope requests, 8 specialist chats). A harness test runs all 100 against a scripted stand-in to prove the plan and pass rules; real quality is measured only on a real GPU.
- **One paste at home:** `docs/intelligence/HOME.md`. Tests → real-GPU smoke → deploy with the live site's own public settings (Google sign-in ID, API, optional features read from its JavaScript) → live checks → 100-test battery that saves three websites per model.
- Checks this round: 87/87 feature tests, 65/65 existing tests, typecheck, zero-spend, build, Pages functions bundle with Wrangler 4.176.0, landing chat 8/8 in Chrome, battery driver end-to-end (honest "no GPU" result here).

## Update 2026-12-19 (evening): rebuilt on the live code, stronger models, public release

**Source:** `main` at `0c83bed` (Sankeerth's merge of `site-builder`, the code driftai.pages.dev runs). Branch `drift-intelligence-v2`.

**Stronger models (all free, on-device, Apache-2.0, pinned):**

| Tier | Model | First download | GPU memory (WebLLM estimate) | Pinned revision |
|---|---|---|---|---|
| Most powerful | Qwen3.5 9B (q4f16) | 5,061,443,935 B + 7,693,529 B WASM | ≈ 6.3 GB | `mlc-ai/Qwen3.5-9B-q4f16_1-MLC@c7c5d3f` |
| Balanced | Qwen3.5 4B (q4f16) | 2,390,497,405 B + 7,671,593 B WASM | ≈ 3.8 GB | `mlc-ai/Qwen3.5-4B-q4f16_1-MLC@44b4246` |
| Light | Qwen2.5 1.5B (q4f16 / q4f32) | 880 MB + 6 MB | ≈ 1.6–1.9 GB | unchanged |

- The picker recommends a tier from what WebGPU exposes (16-bit shader support, software-fallback adapter, largest buffer ≥ 4 GiB → most powerful, ≥ 1 GiB → balanced). It never downloads without a click. If a model does not fit, one click switches to the next smaller tier.
- Qwen3.5 "thinking" is turned off (`enable_thinking: false`), so answers are faster and fit the 4k context; any stray `<think>` block is removed before validation. Qwen3.5's own stop tokens are carried into the engine config.
- **Grammar-constrained output:** the model's tokens are constrained to a JSON Schema of Drift's builder turns (WebLLM/xgrammar), so it cannot emit malformed or off-schema JSON. Drift's full validation still runs after. If the grammar engine rejects the schema, the same local model retries once in plain JSON mode. A test proves the schema accepts every valid turn.
- Licences: Qwen/Qwen3.5-9B and Qwen/Qwen3.5-4B model cards list apache-2.0. Converted mlc-ai repos declare none (inherit upstream).

**Where visitors see it:** the landing-page website chat (`TemplateStudio`) gains "Use free on-device AI". Once the person turns it on and the model is loaded, their messages go to the local AI; otherwise the existing template chat answers exactly as before. Signed-in users also get the full studio (website + specialists) from the workspace sidebar. The production build enables this through `frontend/.env.production` (public switches only); delete that file or set the flag to `false` to remove the feature from the build.

**Evidence (this round):** 83/83 intelligence tests; 65/65 existing `qa/` tests; typecheck 0; zero-spend guard 0; flag-off build identical to `main` (1,240 KB, 12 assets); flag-on build 0. Chrome (no GPU): landing chat 8/8 (no AI code or model loaded up front, honest no-GPU state, templates still answer, no provider/model hosts contacted, 375 px fits), studio 4/4, real IndexedDB 9/9.

**Still not verified:** any real-model output (no GPU here). Grammar schema acceptance by xgrammar at runtime (falls back automatically if rejected). Real phones. Run `intelligence-battery.html` on a Mac to measure all three tiers.

**Unchanged and reported:** the server builder (`backend/sites`, Anthropic adapter) and paid advisor routes are untouched and not used by Drift Intelligence.

---

**Date:** 2026-12-19 · **Status:** development only, NOT deployed · **Production changes:** NONE · **Cloud adapter:** OFF, mock tests only

## 1. Bottom line

| Area | State |
|---|---|
| Local AI adapter (WebLLM 0.2.89, dedicated worker, streaming, cancel, deadlines, cross-tab lease) | Built. Lifecycle tested with a mock engine. **Real-model inference NOT verified** (no GPU in the build workspace). |
| Reviewed model registry (pinned revisions, byte sizes, WASM integrity hashes, licenses) | Built and tested. Default: Qwen2.5-1.5B-Instruct q4f16 (880,289,238 bytes + 6,225,379-byte WASM). |
| Website builder (typed document, strict validation, one repair, atomic edits, constraints, scope checks) | Built. Tested end-to-end with a scripted *fixture* transport (labelled `fixture`, never `local_ai`). |
| Trusted renderer, sandboxed preview, HTML export | Built. Verified in Chrome: empty `sandbox`, no scripts/network, in-page links work, offline export inert. |
| Revisions, undo/restore, IndexedDB compare-and-swap | Built. Verified in real Chrome IndexedDB across two tabs. |
| Specialists (decimal calculator, constraint ledger, grounded answers) | Built. $520 / retention-without-price-changes / −$34.20 regressions pass. Model wording itself unverified (needs GPU). |
| Mobile, accessibility, honest no-GPU fallback | Built. Layout checked at 320/375/768/1440 px in Chrome (emulated — layout evidence only). |
| Optional Cloudflare free-tier adapter | Built, **disabled**, cannot pass its gates in this repo (by design). Mock-only tests. |
| Zero-spend guarantees | Build guard + network-spy tests with poisoned keys pass. No paid route is reachable from the feature. |

**Not done / needs you:** real-model runs on a real GPU (GPU-01, WEB-01/02 with a real model, the quality gate, UI-02 on a real phone), legal review of model licences before any release, and the current source if it differs from GitHub (see §2).

## 2. Baseline and discrepancy report

- **Source used:** `github.com/SankeerthMallesh/DriftAi`, branch `main`, commit `166b878ecf8f7173cb71e0a79035431acb98ea21` (2026-12-17, "Delete api directory"). Work done on a local branch `drift-intelligence` in an isolated clone. Nothing pushed.
- **Major discrepancy:** the handoff describes `TemplateStudio.tsx`, `siteChat.ts`, `siteTemplates.ts`, `siteArtwork.ts`, `WorkspaceEntry.tsx`, `functions/api/auth-session.js` and a nine-design template builder. **None of these exist on any branch** (`main`, `advisory-board-app`, `notes-and-grok-theme`). The ChatGPT library link could not be opened (it needs your sign-in). Per your instruction I built on `main` as a self-contained module (`frontend/src/intelligence/`), wired in behind a flag. If a newer source with the template builder exists, the builder can be mounted there instead; the core modules do not depend on `App.tsx`.
- **What `main` actually has:** React 18 + Vite 8 + Tailwind 4 frontend (simulator, 8-bot advisory board, notes, calendar, sign-in), Cloudflare Pages proxy `functions/api/[[path]].js` → `https://driftai-api.fly.dev`, FastAPI backend (`main.py`, `bots.py`, `engine.py`, `llm.py`, `db.py` with Postgres or local SQLite). Specialists in the registry: Finance, Analyst, Marketing, Ops, Risk, Supply, CX, CFO — reused unchanged.
- **Baseline checks (before any change):** `npm run build` exit 0 (968 KB). Backend `pytest`: **164 failed, 45 passed, 2 skipped** — pre-existing; the engine's price-elasticity change (REMEDIATION_NOTES P1-1) no longer matches the spec tests (e.g. brief example expects demand 135, gets 126). Unchanged by this work; not fixed (out of scope).
- **Committed build artefacts:** `frontend/.wrangler/tmp/*` (built Pages workers) are checked into the repo. Not touched; worth removing upstream.

## 3. Existing routes that can incur AI costs (reported, not changed, never called)

| Route | Where | Cost path |
|---|---|---|
| `POST /api/bots/chat` | `backend/main.py` → `bots.chat` → `llm.ask` | Anthropic / OpenAI / Gemini when a key or `LLM_PROVIDER` is set (default Anthropic model `claude-opus-5-5`). 1 call per message. |
| `POST /api/decision-brief` | `backend/main.py` → `bots.council` → `llm.ask` | Same providers, 8 calls per brief. |
| Pages proxy `functions/api/[[path]].js` | forwards both routes to Fly | Uses whatever keys the Fly app has. |

The existing advisory board in the simulator still uses these (unchanged behaviour). Drift Intelligence never calls them; `scripts/check-zero-spend.mjs` fails the build if the feature's code mentions them or any provider SDK/endpoint/key. The local start script forces `LLM_PROVIDER=none` and empty keys so even the existing board answers from rules locally.

## 4. What was built (files)

```
frontend/src/intelligence/
  contracts.ts        provenance, failure codes, run request/events, provider interface, limits
  modelRegistry.ts    reviewed, pinned models; AppConfig built only from this list
  egress.ts           worker fetch guard: GET-only, pinned artifact prefixes only
  worker.ts           dedicated worker: WebLLM handler + in-worker WebGPU probe + fetch guard
  localProvider.ts    prepare/stream/cancel/deadline/lease/unload; typed error mapping; cache controls
  router.ts           flags (default off) + free-only routing decision
  context.ts          byte-upper-bound token budget; constraint ledger; price/phone/email patterns
  json.ts             capped, prototype-safe, depth-bounded, control/bidi-safe JSON intake
  storage.ts          IndexedDB + session-only stores; CAS commits; bounded revisions/messages
  cloudProvider.ts    optional same-origin client adapter (off; per-turn consent)
  site/document.ts    SiteDocument/BuilderTurn schemas, section-specific rules, data checks
  site/editor.ts      atomic edits, structural diff, scope checks, reply from real diff
  site/renderer.ts    trusted HTML/CSS renderer, artifact CSP, static artifact checks, SHA-256
  site/builder.ts     one turn end-to-end (≤1 repair), restore, manual edit, labelled starter
  advisors/decimal.ts exact BigInt money math, half-even cents
  advisors/tools.ts   unit economics, direct comparison (with provenance)
  advisors/intent.ts  deterministic arithmetic/follow-up/compare detection
  advisors/session.ts specialist turns, shared ledger, number verification, constraint filter
  ui/*                model consent panel, builder, preview, specialists
  IntelligenceStudio.tsx, dev/battery.ts
frontend/server/intelligence/freeChat.js       optional cloud route logic (not itself a route)
frontend/functions/api/intelligence/*.js       capabilities + free-chat (always 503 here)
frontend/scripts/check-zero-spend.mjs          build guard (runs first in `npm run build`)
frontend/intelligence-battery.html             dev-only real-model battery page
frontend/tests/intelligence/                   74 unit/integration tests + browser checks
scripts/drift-intelligence-local.sh            local start script
DRIFT_INTELLIGENCE.md                          the handoff (README.md preserved)
```

Edited existing files: `App.tsx` (lazy view, behind a build-time flag), `Sidebar.tsx` (one link when enabled), `types.ts` (`'intelligence'` view), `package.json` (scripts, `@mlc-ai/web-llm` pinned exactly `0.2.89`), `package-lock.json`, `.env.example`, root `.gitignore`.

## 5. Architecture decisions and deviations

1. **Builds with the flag off are unchanged.** The lazy import is gated on the literal `import.meta.env.VITE_DRIFT_INTELLIGENCE_ENABLED === 'true'`, so Vite drops the feature and WebLLM entirely: 968 KB, 13 assets, same as baseline.
2. **Preview uses a `data:` URL, not Blob or `srcdoc`** (all with an empty `sandbox`). Tested in Chrome: a Blob URL frame can't follow its own `#section` links; `srcdoc` resolves `#section` against the *app's* URL so a click loaded Drift inside the frame. `data:` behaves like the downloaded file.
3. **WebLLM cache backend = IndexedDB.** The default Cache-API backend downloads with `Cache.add()`, which bypasses the worker's fetch guard. IndexedDB downloads go through `fetch()`, so every artifact request is checked against pinned prefixes.
4. **Pinning:** model URLs use `resolve/<commit sha>/` (never `resolve/main`); WASM libraries come from `binary-mlc-llm-libs@b8abdcc…` with SRI hashes WebLLM verifies (`onFailure: 'error'`). Tokenizer/config SRI hashes were not added (Hugging Face is not reachable from the build workspace); they are revision-pinned instead.
5. **One model for both tasks** (general Qwen2.5-1.5B). Coder-1.5B and Coder-7B are listed as `pending_review` (artifact revision, size and licence not reviewed) and are never offered. 0.5B is experimental, never auto-selected, licence not yet verified.
6. **Token budget** uses UTF-8 bytes as a true upper bound for Qwen's byte-level BPE (+ template allowance) instead of a chars-per-token guess. Over-long requests are refused with "narrow it down", never truncated.
7. **Storage defaults to session-only;** "Keep drafts on this device" is opt-in (handoff §11). Specialist chats are never stored.
8. **No backend changes.** There is no existing workspace-data API to adapt, so `backend/intelligence/` was not created. Specialists use only numbers typed in the chat (with a "fictional example" label toggle).
9. **Cloud adapter cannot be enabled in this repo:** besides all env gates, it needs a verified server session (the app's Google sign-in is decoded client-side only), an atomic free limiter, a reviewed neuron conversion, and an approved model — none exist, so it returns 503. `APPROVED_FREE_MODELS` is intentionally empty.
10. **Advisor model text is post-filtered:** any number not supplied or computed is removed with a note; with "don't change prices" active, sentences proposing discounts/price moves are removed with a note. No action cards are produced.

## 6. Test report

```text
Baseline commit/hash: 166b878ecf8f7173cb71e0a79035431acb98ea21 (main), local branch drift-intelligence
Changed files: 56 (≈6,600 insertions, 46 deletions — includes lockfile, docs, screenshots)
Local environment: Linux 6.18 container, 2 CPU, NO GPU; Node 22.23.5; Python 3.13.18;
                   Google Chrome for Testing 158.0.8127.107 (headless). No user data.
Pinned WebLLM + model IDs/revisions: @mlc-ai/web-llm 0.2.89 (exact);
  default qwen25-1_5b-f16 = mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC @ 9bd564b064631febf14deadcac492efb761d60c3
  fallback qwen25-1_5b-f32 = mlc-ai/Qwen2.5-1.5B-Instruct-q4f32_1-MLC @ a822ee410075710c9673005eafa017b90136b85d
  WASM libs @ mlc-ai/binary-mlc-llm-libs b8abdcc3cf23f1ad9ad72c865377d246961ffdc4 (SRI sha256 pinned)
Commands with exit codes (frontend/):
  npm run test:intelligence   → 0   (74 tests: 74 pass, 0 fail, 0 skipped)
  npm run typecheck           → 0
  npm run check:zero-spend    → 0
  npm run build (flag off)    → 0   (968 KB, 13 assets — identical to baseline)
  VITE_DRIFT_INTELLIGENCE_ENABLED=true npx vite build → 0
  npm audit --omit=dev        → 0   (0 vulnerabilities)
  backend: python -m pytest   → 1   (164 failed / 45 passed / 2 skipped — identical to baseline, pre-existing)
Browser checks (Chrome headless, local preview of flag-on build):
  browser-smoke.cjs → 26/26 pass · idb-check.cjs (real IndexedDB, two tabs) → 9/9 pass
  battery page on GPU-less browser → stops at probe, "GPU-01: NOT RUN", 0 external requests
  Viewports: 1440×900, 768×1024 (light), 375×812, 320×640 (dark, reduced motion) — EMULATED,
  layout evidence only, not mobile WebGPU evidence.
Real inference: NOT RUN (no GPU adapter; Hugging Face not reachable from this workspace).
Cold/warm load and download bytes: not measured. Expected first download 886,514,617 bytes
  (880,289,238 model files + 6,225,379 WASM) per the pinned file listing.
Network evidence: whole browser session recorded via request listener — only 127.0.0.1 and
  accounts.google.com (the existing Google sign-in script in index.html). No model host, no AI
  provider. Unit tests replace global fetch with a throwing spy + poisoned OPENAI/ANTHROPIC/
  GEMINI/Cloudflare keys: zero calls.
Security/cost gate results: all pass (see §7).
License evidence: web-llm, web-runtime, web-xgrammar, web-tokenizers Apache-2.0; loglevel MIT;
  @types/chrome MIT; @webgpu/types BSD-3-Clause. Qwen/Qwen2.5-1.5B-Instruct @989aa79 apache-2.0
  (card metadata). Converted mlc-ai repos declare no licence in card metadata → inherit upstream;
  needs owner legal review + NOTICE before shipping.
Failed/not run checks and why: GPU-01, UI-02, WEB-01/WEB-02 with a real model, real-AI quality
  gate, cold/warm timings, thermal/memory observation — no GPU here. Run them on your Mac (§9).
Known limits and mitigations: §8.
Cloud adapter state: OFF, mock tests only
Production changes: NONE
```

## 7. Requirement → evidence

| ID | Evidence | Result |
|---|---|---|
| COST-01 | `cost.test.ts`: builder + specialists with poisoned keys, fetch spy | pass, 0 calls |
| COST-02 | router tests: no device → unavailable; cloud never chosen without readiness + consent | pass |
| COST-03 | each gate (kill switch, malformed flag, plan, expired/unknown review, unapproved model, spend ≠ 0, no binding, no limiter, no neuron conversion, no session) → 503, binding 0 calls | pass |
| COST-04 | 25 concurrent reservations, cap 1000, 100 each → exactly 10 succeed | pass (mock) |
| COST-05 | browser session network log; worker egress guard tests | pass (no model loaded) |
| LIC-01 | registry test: IDs exist in installed WebLLM, 40-hex revisions, SRI format, no `resolve/main`, exact version pin | pass |
| GPU-01 | real model generation | **NOT RUN** |
| GPU-02 | headless Chrome: "no GPU adapter" typed message, no download, no fallback; mock tests for missing `shader-f16` | pass |
| GPU-03 | mock: storage-full pre-check, cancel terminates worker, never false-ready; error mapping | pass (mock) |
| RUN-01 | mock: delta→complete order, cancel interrupts, deadline + hung engine → worker recreated, stale suppression, busy lease | pass (mock) |
| RUN-02 | cut-off (`length`) never repaired/committed; bad JSON → one repair; unknown fields rejected | pass |
| WEB-01/02 | real-model originality | **NOT RUN** (battery page measures it on your device) |
| WEB-03 | headline-only edit: structural diff = 1 text change, rest byte-identical, hash changes; extra change rejected | pass |
| WEB-04 | question → answer, no revision; restore reuses exact bytes + hash | pass |
| WEB-05 | invalid op, dangling anchor, duplicate id, hero moved, stale base, cancel before commit | pass |
| WEB-06 | Chrome: download name, offline reload, only `#` links, 0 extra requests, CSP present | pass |
| SEC-01 | script/handler/CSS url/link/meta refresh/iframe/entity payloads rejected; renderer static checks | pass |
| SEC-02 | no tool/shell/publish capability exists; edit ops are a closed set (`runShell` rejected) | pass (by construction) |
| SEC-03 | scope isolation (memory + real IndexedDB), hashed user scope keys | pass |
| SEC-04 | origin spoof, CSRF header, no session, old consent, extra fields, model override, system-role injection, oversize, `__proto__` → rejected before binding; `no-store` | pass |
| DATA-01 | reload keeps head; pending run → interrupted (real IndexedDB) | pass |
| DATA-02 | two-tab race → one commit, one `stale_base`; idempotent message ids; no resurrection | pass |
| DATA-03 | clear chat keeps draft; delete one project keeps others | pass |
| ADV-01 | $1,200 / $480 / $200 / **$520**, Finance and Analyst, without a model; follow-ups (revenue; 150 units → $700) | pass |
| ADV-02 | discount/price sentences removed across Finance → CX; explicit removal lifts the rule | pass (fixture text) |
| ADV-03 | missing inputs named, nothing invented; fictional label | pass |
| ADV-04 | $493.00 vs $458.80 → −$34.20 labelled "not the Drift Gap"; engine Drift Gap = current − optimal ≤ 0 for all templates; labour cliffs = exactly one worker | pass |
| UI-01 | 4 viewports: no horizontal overflow, targets ≥ 40 px, keyboard reaches composer, reduced motion | pass (emulated) |
| UI-02 | real phone GPU | **NOT RUN** |
| REG-01 | existing build/typecheck unchanged; flag-off bundle identical; backend tests identical to baseline | pass (no regressions; baseline backend failures pre-exist) |
| BUILD-01 | commands and exit codes above | pass |

## 8. Known limits

- **Quality of a 1.5B model is unknown.** It may often need the one repair attempt or fail the checks. If it misses the ≥90% bar on your device, mark it experimental; a bigger model needs its own review and opt-in.
- **Constraint and contact-data checks are deterministic patterns** (prices, phones, emails, price-change advice). They catch the common cases, not every paraphrase. Marketing copy is labelled as suggested and should be reviewed.
- **Mobile WebGPU support varies.** Many phones will land on the honest "can't run" state; that path is fully usable (manual edits, plain template, calculator, simulator).
- **The main-thread WebLLM chunk is ~6.1 MB** (2.2 MB gzipped), loaded only after "Check this device" in the AI view. Could be slimmed later by moving cache checks into the worker.
- **Cross-tab lease** uses Web Locks; on browsers without it only in-tab exclusivity applies.
- **No app-wide CSP exists today.** If one is added, the AI view needs `worker-src 'self'`, `'wasm-unsafe-eval'`, and `connect-src` for `huggingface.co`, its CDN redirect hosts (`*.hf.co`, `cas-bridge.xethub.hf.co`) and `raw.githubusercontent.com` — verify on a real download before tightening.
- **On-device drafts are not encrypted** and readable by anyone with the browser profile; the UI says so.
- **Specialists don't read the simulator's plans** (no verified workspace-data API exists); they use numbers typed in the chat.

## 9. Run it, test it, reset, roll back

```bash
# Start (Mac or Linux) — loopback only, paid AI off, temp data, Ctrl-C cleans up:
bash scripts/drift-intelligence-local.sh

# Tests and checks (from frontend/):
npm run test:intelligence && npm run typecheck && npm run check:zero-spend && npm run build
cd ../backend && .venv-drift-local/bin/python -m pytest -q    # baseline: 164 pre-existing failures
```

**Real-model evidence on your Mac (GPU-01, WEB-01/02, quality gate):** with the script running, open `http://127.0.0.1:5173/intelligence-battery.html` in desktop Chrome, press **Start battery** (downloads ~0.9 GB once), keep the tab in front, then download the results JSON. It runs 3 businesses × 3 seeded runs, a headline-only edit, a question, an unsupported request and specialist checks, and reports the valid-task rate against the 90% bar. Then try the app itself: Drift Intelligence → Check this device → Download and start. For UI-02, open the same URL on a phone on your network only if you deliberately change `--host` (not recommended); otherwise mark it NOT RUN.

**Reset local data:** in the app, *Privacy and storage → Delete all saved drafts* and *Remove downloaded model*. The start script's backend data is deleted on exit.

**Roll back:** set `VITE_DRIFT_INTELLIGENCE_ENABLED=false` (default — the feature is not even built), or discard this branch (`git checkout main`), or apply the patch in reverse.
