# Drift Intelligence — one paste at home

Open **Terminal** on your Mac and paste this one command:

```bash
cd ~ && { [ -d DriftAi-home/.git ] && git -C DriftAi-home pull -q --ff-only origin main || git clone -q https://github.com/SankeerthMallesh/DriftAi.git DriftAi-home; } && bash DriftAi-home/scripts/drift-home.sh
```

It uses its own copy in `~/DriftAi-home`, so your other DriftAi folders are untouched.

## What happens

| Step | What you see | Your part |
|---|---|---|
| 1. Checks the Mac | ✓ Node, Chrome, disk space, internet | Nothing (if Node or Chrome is missing it says exactly what to install) |
| 2. Automated tests | ✓ typecheck, 87 feature tests, 65 existing tests, zero-spend check, build | Nothing |
| 3. Real-GPU smoke test | A Chrome window opens and runs the light model on 6 tests | Leave the window open (first time: ~0.9 GB download) |
| 4. Deploy | Copies the live site's public settings, builds, uploads with Cloudflare's `wrangler`, then checks the live site | **Only if not logged in:** a browser tab asks you to log in to Cloudflare (the account that owns driftai.pages.dev) and press Allow |
| 5. 100-test battery | Chrome runs 100 tests on every model your Mac can run | Leave it running (a few hours; Mac kept awake). A Finder window opens with the results |

It stops at the first problem, says why, and does **not** deploy if any test fails. Full log: `~/.cache/drift-ai/run-<date>.log`.

## The results folder (`~/Desktop/Drift-AI-results-<date>`)

- `summary.md` — pass rates per model, seconds per website, tokens per second.
- `websites/<model>/1-…html`, `2-…html`, `3-…html` — three websites each model made (double-click to open).
- `websites-all/…` — one website per business for every model.
- `report.json` — every test.

## Options

```bash
DRIFT_SKIP_DEPLOY=1 bash ~/DriftAi-home/scripts/drift-home.sh     # test only
DRIFT_SKIP_BATTERY=1 bash ~/DriftAi-home/scripts/drift-home.sh    # deploy, skip the long battery
DRIFT_TESTS=20 bash ~/DriftAi-home/scripts/drift-home.sh          # shorter battery
DRIFT_CF_PROJECT=name DRIFT_CF_BRANCH=main bash …                 # if auto-detection picks wrong
```

## If something goes wrong

- **"no Pages project serving driftai.pages.dev"** — you're logged in to a Cloudflare account that doesn't own the site. Run `npx wrangler@4.176.0 logout`, paste again and log in with the right account, or ask Sankeerth to run it.
- **A model "did not load"** — your Mac doesn't have enough GPU memory for that tier. That's expected for the 9B model on 8 GB Macs; visitors on such Macs get offered the next tier.
- **Roll back the site** — Cloudflare dashboard → Workers & Pages → the project → Deployments → previous deployment → *Rollback*. Or remove `frontend/.env.production` and deploy again to remove the feature.
