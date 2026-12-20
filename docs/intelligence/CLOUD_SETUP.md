# Drift Cloud AI: free setup (Groq free plan)

There are two free cloud options; set up **one**:
- **Groq (this page): recommended.** gpt-oss-120b, the strongest free model; anyone can use it (with a per-visitor daily cap); setup is one key and a few variables.
- **Cloudflare Workers AI** (`FREE_CLOUD_SETUP.md`): Llama 3.3 70B, about 22 sites a day, signed-in users only, needs a D1 database.
`DRIFT_CLOUD_PROVIDER=groq` picks Groq; leave it unset to use Workers AI.

Drift Cloud AI makes websites with **gpt-oss-120b** on **Groq's free plan**, which is much smarter and faster than the on-device model. It costs nothing because the Groq account has **no payment method**: when the free limit runs out, Groq answers "too many requests" and the site switches to the on-device AI. There's no bill.

**Never add a card or billing to this Groq account.** That's the only thing that could ever cost money.

## 1. Get a free Groq key (5 minutes, no card)
1. Go to https://console.groq.com and sign up (Google sign-in works).
2. Open **API Keys** → **Create API Key** → name it `driftai` → copy it. It starts with `gsk_`.
   - Don't paste it into any chat, email or file. It goes straight into Cloudflare (step 2).
3. Check **Settings → Billing**: it should say Free plan, with no payment method.

## 2. Put it in Cloudflare (the key stays on the server)
Cloudflare dashboard → **Workers & Pages** → the project serving driftai.pages.dev → **Settings** → **Variables and Secrets** → **Add**, for **Production**:

| Name | Type | Value |
|---|---|---|
| `GROQ_FREE_KEY` | **Secret** | the `gsk_…` key |
| `DRIFT_FREE_CLOUD_ENABLED` | Text | `true` |
| `DRIFT_CLOUD_PROVIDER` | Text | `groq` |
| `DRIFT_GROQ_NO_CARD_CONFIRMED` | Text | `true` (only if step 1.3 shows no payment method) |
| `DRIFT_CLOUD_PER_VISITOR_DAILY` | Text | `15` (optional: free websites per visitor per day) |

Save.

## 3. Redeploy
Run the usual command on the Mac (variables apply from the next deployment):
```
cd ~ && for f in mac-cleanup drift-deploy-home drift-all; do curl -fsSL "https://raw.githubusercontent.com/SankeerthMallesh/DriftAi/main/scripts/$f.sh" -o ~/$f.sh || break; done && bash ~/drift-all.sh
```
Check: https://driftai.pages.dev/api/intelligence/capabilities should show `"ready":true` and `"model":"gpt-oss-120b"`.

## What visitors see
"Use free Drift AI" → **Turn on Drift Cloud AI** (with a note that messages go to Groq) or the on-device option. The chat labels say which one is in use.

## Limits (free plan, shared by everyone)
Roughly 8K tokens a minute and 200K tokens a day for the whole account. That's about one website a minute and a few dozen a day. Check the real numbers at console.groq.com → Settings → Limits. Past the limit, visitors fall back to the on-device AI automatically.

## Turning it off
Set `DRIFT_FREE_CLOUD_ENABLED` to `false` in Cloudflare (or delete the key at console.groq.com). It's off from the next request.
