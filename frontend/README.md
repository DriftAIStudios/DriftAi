# Drift web app

Owners enter their own numbers, see profit at every price, compare two plans, ask eight specialist bots, and print a one-page brief. Needs Node 20.19 or newer.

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
| `BotBoardDock.tsx` | Bot switcher and chat |
| `DecisionBriefModal.tsx` | The printable brief |
| `fallbackEngine.ts`, `fallbackBots.ts` | The built-in engine and bots |
| `api.ts` | Server calls, with the built-in versions as backup |

`fallbackEngine.ts` and `fallbackBots.ts` copy `backend/engine.py` and the rules in `backend/bots.py`. Change both sides together, then run `pytest` in `backend/`, which checks that they still match.
