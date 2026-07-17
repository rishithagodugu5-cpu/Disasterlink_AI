# CrisisLink AI — Hackathon MVP

Scoped-down build: **SOS system + hazard image detector + emergency chatbot**,
wired into one real, working app. No Kafka cluster, no trained YOLO model, no
cloud deploy — those are described as "future roadmap" in your pitch, not built.

## Run it (2 minutes)

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Open **http://localhost:8000** — that's the whole app, frontend included.

Optional: `export OPENAI_API_KEY=sk-...` before starting the server to get real
LLM chatbot replies. Without it, the chatbot still works using built-in
rule-based answers (first aid, floods, fires, earthquakes, shelters, emergency
numbers) — good enough for a demo and zero risk of an API outage on stage.

## What's actually real vs. what's simulated

| Feature | How it works |
|---|---|
| SOS button | Real: captures browser geolocation, POSTs to FastAPI, stored + broadcast live over WebSocket to the "Live Activity Feed" panel |
| Role registration (Module 2) | Real: `/api/register` stores users by role (Citizen, Volunteer, NGO, Government Official, Medical Team, Police, Fire Department), broadcasts live, feeds the "Registered" / "Responders" header stats |
| Resource marketplace (Module 2) | Real: `/api/resource-requests` lets anyone post a request (Food, Medicine, Blankets, Generators, Power Banks, Boats, Blood, Ambulance, Water, Rescue Equipment) with urgency; others POST an offer via `/api/resource-requests/{id}/offer`; both broadcast live over the same WebSocket. **This is a real-time system, but it's WebSocket broadcast, not Kafka** — say so if asked, and mention Kafka as the natural swap-in for `manager.broadcast()` at scale |
| Hazard detector | Real CV: analyzes actual pixel color/edge statistics of the uploaded photo (blue dominance → flood, red/bright → fire, high edge energy → debris/damage). Not a trained neural net — say so if judges ask, it's still a genuine algorithm running on real image data |
| Chatbot | Real LLM call if `OPENAI_API_KEY` set, otherwise real keyword-matched rule engine — both are live code paths, not fake |
| Risk map, AI matching engine, drone feed, digital twin | **Not built** — mention as roadmap only, don't claim they're live |

## 3-hour task split for a 4-person team

1. **Backend owner** — run `backend/main.py`, verify the three endpoints with
   curl/Postman first (`/api/sos`, `/api/detect-hazard`, `/api/chat`), then
   tune the hazard-detection thresholds in `analyze_image()` against a few
   real test photos (a flooded road photo, a fire photo, a normal road photo).
2. **Frontend owner** — polish `frontend/index.html`: swap in real disaster
   photos for testing, adjust copy, make sure the SOS feed animates nicely.
3. **AI/chatbot owner** — get an OpenAI key working, tighten `SYSTEM_PROMPT`,
   expand `FALLBACK_RESPONSES` with more first-aid/local-language entries.
4. **Demo/story owner** — rehearse the judge walkthrough below, prep 3-4 test
   images in advance (don't rely on a live photo search during the demo),
   prep the pitch on the "what's real vs. roadmap" honesty (judges respect
   this far more than overclaiming Kafka/YOLO you don't have).

## Suggested demo script (fits the judge demo in your spec, scoped to what's built)

1. Open the console. Point out the live status pill (WebSocket connected).
2. Fill in the SOS form as a flood victim, hit **Send SOS** — it appears
   instantly in the Live SOS Feed panel (open the app in a second tab/window
   to make the "real-time" broadcast obvious).
3. Switch to **Hazard Detector**, upload a photo of a flooded street —
   walk through the confidence bars, explain the pixel-based approach.
4. Switch to **Emergency Chatbot**, ask "what do I do in a flood" and
   "first aid for bleeding" live.
5. Close with the roadmap slide: Kafka resource marketplace, AI route
   re-planning, command-center dashboard, digital twin — framed as
   next milestones, not vaporware you're pretending is done.

## Fastest realistic extensions if you have spare minutes

- Add a static Mapbox/Leaflet map with a few hardcoded shelter markers —
  cheap visual win, ~20 minutes, no backend changes needed.
- Persist `SOS_ALERTS` to SQLite instead of memory (5 lines with `sqlite3`),
  mention it as "swap-in for Postgres" in the pitch.
