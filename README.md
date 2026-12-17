# Drift

The current app is [`frontend/`](frontend/README.md), with its server in [`backend/`](backend/README.md). Owners enter their own numbers and ask an eight-bot advisory board.

The rest of this page covers the first version, a café-only simulator in `web/` and `api/`.

An economics simulator for a small café. Move the price, ad spend and wage, and see how far your profit sits from the best you could do. An AI coach explains the gap and gives you one thing to try.

## Run it

The web app works on its own, with a built-in engine and a rule-based coach.

```bash
cd web && npm install && npm run dev
```

For the Claude coach, also run the API ([uv](https://docs.astral.sh/uv/) needed). It uses `ANTHROPIC_API_KEY` or an `ant auth login` sign-in.

```bash
cd api && uv run uvicorn main:app --port 8000
```

Then copy `web/.env.example` to `web/.env.local` and restart the web app.

## Layout

| Path | What it is |
| --- | --- |
| `model.json` | Every number in the simulation. Both engines read it. |
| `coach.md` | The coach's instructions to Claude. |
| `web/src/fallbackEngine.ts` | The engine and rule-based coach, in the browser. |
| `api/engine.py` | The same engine in Python. |
| `api/coach.py` | Asks Claude for a diagnosis. |
| `api/main.py` | `POST /api/simulate` and `POST /api/diagnose`. |

## How the shop works

- Demand: `(420 - 48 × price) × ad lift`. Ad lift climbs from 1 toward 1.5, and each dollar adds less than the last.
- Baristas: one per 60 cups, rounded up. That rounding is what makes the cliffs.
- Profit: `cups × (price - unit cost) - baristas × 8 × wage - ads - 120`.
- Supply Shock raises the unit cost from $1.10 to $2.60.
- Compound Runway runs 90 days. Prices under $5.50 grow demand daily, and prices over it shrink it.

These numbers are made up for teaching. They are not from a real café.

## Settings

| Variable | For | Default |
| --- | --- | --- |
| `VITE_API_URL` | web | none (built-in engine) |
| `DRIFT_ORIGINS` | api | `http://localhost:5173,http://127.0.0.1:5173` |
| `DRIFT_DIAGNOSES_PER_MINUTE` | api | `20` for the whole server |

## Test

```bash
cd api && uv run pytest
```

This needs `npm install` in `web` first, because it checks that the two engines agree.
