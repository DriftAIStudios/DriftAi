# DriftAi Remediation Summary (P0 / P1 / P2)

## P0 Fixes
- **P0-1 Backend Fly.io & CORS**:
  - Added `backend/Dockerfile`, `backend/fly.toml` (`internal_port = 8080`, non-blocking `GET /health` check), and `backend/.dockerignore`.
  - Updated `backend/main.py`: `GET /health` returns `{"status": "ok", "ok": true, ...}` with zero blocking startup calls; CORS allows `https://driftai.pages.dev`, `http://localhost:5173`, `http://127.0.0.1:5173`, methods `GET/POST/PUT/PATCH/DELETE/OPTIONS`, and immediate preflight caching.
  - Updated `frontend/functions/api/[[path]].js`: added `AbortController` timeouts (15s standard / 90s LLM), immediate `OPTIONS` preflight handling, clean JSON error responses (`502`/`504`) instead of HTML error pages, and status/header passthrough.
- **P0-2 Frontend API Client**:
  - Fixed `frontend/src/api.ts` so empty/unset `VITE_API_URL` uses same-origin `/api/*` Cloudflare Pages proxy by default unless `VITE_OFFLINE_MODE === "true"`.
  - Surfaced live connection state (`live`, `reconnecting`, `offline`) in both `LandingPage.tsx` and the Simulator header in `App.tsx`.

## P1 Fixes
- **P1-1 Combined Demand Price Elasticity**:
  - Applied price elasticity to `(baseline_daily_demand + effective_ad_demand) * (price / baseline_price) ** -price_elasticity` in both `backend/engine.py` and `frontend/src/fallbackEngine.ts`.
  - Added zero-baseline guard (`demand = 0`) and ad saturation cap (`3x baseline_daily_demand`).
- **P1-2 Below-Cost `break_even_units`**:
  - Returns `null` when `avg_price - unit_cost <= 0` in both backend and frontend engines (and `break_even_delta: null` in `compare()`).
  - Updated `KpiStrip.tsx`, `CompareStrip.tsx`, `SimulationChart.tsx`, `backend/bots.py`, `frontend/src/fallbackBots.ts`, and `frontend/src/notes.ts` to display `"N/A (selling below cost)"`.
- **P1-3 Adaptive Price Sweep & Performance**:
  - Sweep bounds computed relative to `baseline_price` (`max(0.5, min(avgPrice, baselinePrice * 0.5))` to `max(avgPrice, baselinePrice * 2.5)`) with adaptive step capped at ~400 points (`baseline_price=500` runs in **1.39 ms**).
  - Debounced `/api/simulate` calls to `150 ms` during slider drags in `App.tsx` with `useMemo` simulation caching.
- **P1-4 Rounding Parity, `labor_cliffs` & Template Utilization**:
  - Replaced buggy JS rounding with decimal-exact `BigInt` banker's rounding matching Python `Decimal(..., ROUND_HALF_EVEN)` (`1.005 -> 1.0`, `1.015 -> 1.02`, `2.5 -> 2`, `3.5 -> 4`).
  - Evenly sampled `labor_cliffs` across the full sweep range instead of `.slice(-60)`.
  - Tuned default capacities on `salon_service` (`8`, 79% utilization) and `fitness_studio` (`45`, 88% utilization).
- **P1-5 `/api/calendar` FastAPI CRUD + Schema**:
  - Added `GET`, `POST` (201), `PATCH`, `PUT`, and `DELETE` (204) `/api/calendar` endpoints in `backend/main.py` and Pydantic models in `backend/models.py`.
  - Added `public.calendar_events` table (with RLS) to `backend/schema.sql`, plus thread-safe SQLite fallback in `backend/db.py` when `DATABASE_URL` is unset (with lazy `psycopg` imports).
- **P1-6 Mobile Navigation Drawer**:
  - Added `md:hidden` hamburger/drawer menu in `LandingPage.tsx` (`aria-expanded`, `aria-label="Open navigation menu"`) exposing all 4 navigation links with Escape-key dismissal and `overflow-x: hidden`.

## P2 Fixes
- Raised sub-12px typography across 7 TSX files and `SimulationChart.tsx` SVG labels to a `12px` minimum floor.
- Brightened dark-mode `--faint` to `#a1a1aa` and `--soft` to `#c4c4cc` for WCAG AA contrast.
- Added `@media (prefers-color-scheme: light)` token defaults respecting explicit `[data-theme]` overrides and mirrored in `frontend/index.html`.
- Added `frontend/src/ErrorBoundary.tsx` with retry button and wrapped major views in `App.tsx`.
- Added `body.is-printing-brief` print CSS fallback in `index.css` and toggled it in `DecisionBriefModal.tsx`.
- Added `React.lazy()` + `Suspense` view skeletons in `App.tsx` and Rollup `manualChunks` (`recharts`, `icons`, `react-vendor`) in `frontend/vite.config.ts`.

## Fly.io Diagnostic Commands
```bash
flyctl status -a driftai-api
flyctl logs -a driftai-api --no-tail
flyctl checks list -a driftai-api
curl -i https://driftai-api.fly.dev/health
curl -i -X OPTIONS https://driftai-api.fly.dev/api/simulate \
  -H "Origin: https://driftai.pages.dev" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type"
```
