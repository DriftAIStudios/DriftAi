# DriftAI — notes for Claude Code

- Frontend: `frontend/` (React 18 + Vite 8 + Tailwind 4). Backend: `backend/` (FastAPI). Live site: driftai.pages.dev (Cloudflare Pages, deployed with Wrangler — pushing to `main` does not deploy).
- **Drift Intelligence** (free on-device AI for the website chat and specialists): read `docs/intelligence/CLAUDE_CODE_README.md` before working on it.
- Never add paid AI APIs, billing or paid services to Drift Intelligence (`npm run check:zero-spend` enforces it). Don't call `/api/bots/chat` or `/api/decision-brief` from it.
- Before deploying or pushing to `main`, ask the owner. Check that the live site has no changes missing from GitHub (see the README, §6).
- Checks: `cd frontend && npm run typecheck && npm run test:intelligence && node --test qa/*.test.mjs && npm run build`.
