# Drift backend

Works out daily profit, break-even, staffing cliffs and the best price for a small business, then lets the owner ask an eight-bot advisory board about it. Needs Python 3.11 or newer.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env
.venv/bin/uvicorn main:app --reload --port 8010
```

Open `http://localhost:8010/docs` to try every endpoint. It runs with an empty `.env`: the maths works, all eight bots answer from plain rules, and nothing is saved.

To save plans, chats and memos, run `schema.sql` on your database once (in Supabase, paste it into the SQL editor), then set `DATABASE_URL` in `.env`.

| Endpoint | What it does |
| --- | --- |
| `GET /api/templates` | Four example businesses |
| `POST /api/simulate` | All the maths for one plan. No AI. |
| `POST /api/compare` | Plan B minus Plan A |
| `GET /api/bots` | Names, roles, colors, [Lucide](https://lucide.dev) icon names and focus areas |
| `POST /api/bots/chat` | Ask one bot, or `"auto"` to let Drift choose |
| `POST /api/decision-brief` | Seven specialists at once, then the Virtual CFO's memo |

| File | What it does |
| --- | --- |
| `engine.py` | All the maths. No AI, database or network. |
| `bots.py` | The eight bots, the auto-router and the council. |
| `llm.py` | One call to Anthropic, OpenAI or Gemini. |
| `templates.py` | The example businesses. |
| `main.py`, `models.py` | The endpoints and their data shapes. |
| `db.py`, `schema.sql` | Saving, and the tables. |

## How the bots stay honest

The engine decides every status, verdict, risk category, total and suggested input. The LLM only supplies wording. If its text has a number the engine did not compute, that one answer is swapped for the plain-rules version. The check covers numbers, not reasoning, so an LLM can still explain a correct number badly.

Response headers say who worded an answer: `X-Reply-Source`, `X-Memo-Source`, and `X-Llm-Opinions` (how many of the seven takes).

A chat message uses one LLM call and a Decision Brief uses eight. `LLM_CALLS_PER_MINUTE` caps the whole server. There is no login or per-visitor limit yet, so add one before putting this on the public internet with a paid key.

## Good to know

- **Slider drags:** `POST /api/simulate` saves a plan each time. Send `"save": false` while a slider is moving.
- **Search limit:** ad customers are a fixed number added to demand, so they buy at any price. With enough of them, the best price is just the highest one searched. The result then includes the warning `optimal_price_at_search_limit`, and the board suggests a small test instead.
- **`next_test`:** the best price within 10% of today's.
- **Drift Gap:** never above zero. Today's price always competes in the search, even if it is not on the $0.05 grid.
- **Other businesses:** send `"business_type": "other"` for anything without a preset.
- **Metrics in requests:** `current_metrics`, `plan_a_metrics` and `plan_b_metrics` are accepted but recomputed.
- **Privacy:** session ids are hashed before saving. The business name, emails and phone numbers are removed from chat messages before they are saved or sent to the LLM. Other names an owner types are not caught. The research views in `drift_private` leave out plan labels and message text.

## Test

```bash
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt && .venv/bin/pytest
```

Set `TEST_DATABASE_URL` to an empty, throwaway database to test saving too.
