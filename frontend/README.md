# Drift web app

Owners enter their own numbers, see profit at every price, compare two plans, keep notes that Drift adds the numbers to, ask eight specialist bots, and print a one-page brief. Needs Node 20.19 or newer.

```bash
npm install && npm run dev
```

Open `http://localhost:5173`. With no setup, it uses a built-in engine and rule-based bots, so it works before the server is live.

To use the server, start [the backend](../backend/README.md) on port 8010, copy `.env.example` to `.env.local` and restart. If the server stops answering, the app switches to the built-in engine and tries the server again 15 seconds later.

| File | What it does |
| --- | --- |
| `App.tsx` | Page layout, plans, undo and saving |
| `BusinessPanel.tsx` | The owner's numbers and sliders |
| `KpiStrip.tsx` | The five cards and the alerts |
| `SimulationChart.tsx` | Profit at every price |
| `MoneyCharts.tsx` | Where the money goes, and what happens if sales change |
| `CompareStrip.tsx` | Plan B against Plan A |
| `Sidebar.tsx` | The list of notes, search and the theme switch |
| `NotePage.tsx` | Writing, dictating and enhancing one note |
| `notes.ts` | Reads notes with fixed rules, no AI: ideas, to-dos, recipes and search |
| `Composer.tsx` | The question box and the recipes menu |
| `BotBoardDock.tsx` | Bot switcher and chat |
| `DecisionBriefModal.tsx` | The printable brief |
| `fallbackEngine.ts`, `fallbackBots.ts` | The built-in engine and bots |
| `api.ts` | Server calls, with the built-in versions as backup |
| `format.ts` | How money is written |

Notes are saved only in the owner's browser and are never sent to the server. Dictation uses the browser's own speech feature, which may send audio to the browser's maker.

`fallbackEngine.ts` and `fallbackBots.ts` copy `backend/engine.py` and the rules in `backend/bots.py`. Change both sides together, then run `pytest` in `backend/`, which checks that they still match.

## Drift Intelligence (development preview)

Local, on-device AI for the website builder and specialists (WebLLM in the browser; no paid APIs). Off by default and not included in builds unless `VITE_DRIFT_INTELLIGENCE_ENABLED=true`. Start everything locally with `bash scripts/drift-intelligence-local.sh` from the project root. Tests: `npm run test:intelligence`. Details, evidence and limits: [`docs/intelligence/REPORT.md`](../docs/intelligence/REPORT.md); the original brief is [`DRIFT_INTELLIGENCE.md`](../DRIFT_INTELLIGENCE.md).
