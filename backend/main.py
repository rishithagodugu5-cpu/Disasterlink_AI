"""
CrisisLink AI - Hackathon MVP Backend
--------------------------------------
Working features, wired end-to-end:
  1. SOS System           -> POST /api/sos               (+ live feed via WebSocket /ws/dashboard)
  2. Hazard Detector       -> POST /api/detect-hazard      (real pixel-based CV heuristic, not a mock random number)
  3. Emergency Chatbot      -> POST /api/chat                (uses OpenAI if OPENAI_API_KEY is set, else rule-based fallback)
  4. Role Registration       -> POST /api/register            (Citizen / Volunteer / NGO / Govt / Medical / Police / Fire)
  5. Resource Marketplace     -> POST /api/resource-requests    (request + offer help, live via the same WebSocket)

Run:
  pip install -r requirements.txt
  uvicorn main:app --reload --port 8000

Then open http://localhost:8000
"""

import io
import os
import json
import time
import uuid
from typing import List

import numpy as np
from PIL import Image
from fastapi import FastAPI, UploadFile, File, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

# ---------------------------------------------------------------------------
# App setup
# ---------------------------------------------------------------------------

app = FastAPI(title="CrisisLink AI - Hackathon MVP")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# in-memory "database" - fine for a hackathon demo, swap for Postgres later
SOS_ALERTS: List[dict] = []
USERS: List[dict] = []
RESOURCE_REQUESTS: List[dict] = []

ROLES = ["Citizen", "Volunteer", "NGO", "Government Official", "Medical Team", "Police", "Fire Department"]
RESOURCE_TYPES = [
    "Food", "Medicine", "Blankets", "Generators", "Power Banks",
    "Boats", "Blood", "Ambulance", "Water", "Rescue Equipment",
]


# ---------------------------------------------------------------------------
# 1. SOS SYSTEM
# ---------------------------------------------------------------------------

class SOSRequest(BaseModel):
    name: str
    blood_group: str = "Unknown"
    emergency_contact: str = "N/A"
    disaster_type: str = "Unspecified"
    lat: float
    lng: float
    notes: str = ""


class ConnectionManager:
    """Broadcasts new SOS alerts to any connected command-center dashboards."""

    def __init__(self):
        self.active: List[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.active.append(ws)

    def disconnect(self, ws: WebSocket):
        if ws in self.active:
            self.active.remove(ws)

    async def broadcast(self, message: dict):
        dead = []
        for ws in self.active:
            try:
                await ws.send_text(json.dumps(message))
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


manager = ConnectionManager()


@app.post("/api/sos")
async def send_sos(req: SOSRequest):
    alert = {
        "id": str(uuid.uuid4())[:8],
        "timestamp": time.time(),
        **req.dict(),
        "status": "ACTIVE",
    }
    SOS_ALERTS.append(alert)
    await manager.broadcast({"type": "new_sos", "alert": alert})
    return {"ok": True, "alert": alert}


@app.get("/api/sos")
async def list_sos():
    return {"alerts": list(reversed(SOS_ALERTS))}


@app.websocket("/ws/dashboard")
async def dashboard_ws(ws: WebSocket):
    await manager.connect(ws)
    try:
        while True:
            # dashboard doesn't need to send anything, just keep the socket open
            await ws.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(ws)


# ---------------------------------------------------------------------------
# 2. MODULE 2 - REAL-TIME COMMUNITY CRISIS ORCHESTRATOR
# ---------------------------------------------------------------------------
# Registration + a live resource marketplace. Real HTTP + WebSocket broadcast
# (same ConnectionManager as SOS) standing in for the Kafka event bus - the
# request/offer/fulfill flow is genuinely real-time, just not Kafka-backed.
# Swap manager.broadcast() for a Kafka producer later without touching the UI.

class RegisterRequest(BaseModel):
    name: str
    role: str
    phone: str = "N/A"
    org_name: str = ""
    lat: float
    lng: float


@app.get("/api/roles")
async def get_roles():
    return {"roles": ROLES}


@app.post("/api/register")
async def register_user(req: RegisterRequest):
    if req.role not in ROLES:
        raise HTTPException(400, f"role must be one of {ROLES}")

    user = {
        "id": str(uuid.uuid4())[:8],
        "timestamp": time.time(),
        **req.dict(),
    }
    USERS.append(user)
    await manager.broadcast({"type": "new_user", "user": user})
    return {"ok": True, "user": user}


@app.get("/api/users")
async def list_users(role: str | None = None):
    users = USERS if not role else [u for u in USERS if u["role"] == role]
    return {"users": list(reversed(users)), "count": len(users)}


class ResourceRequestIn(BaseModel):
    requester_name: str
    resource_type: str
    quantity: str = "1"
    urgency: str = "Medium"  # Low | Medium | Critical
    lat: float
    lng: float
    notes: str = ""


class OfferIn(BaseModel):
    helper_name: str
    role: str = "Volunteer"
    contact: str = "N/A"


@app.get("/api/resource-types")
async def get_resource_types():
    return {"resource_types": RESOURCE_TYPES}


@app.post("/api/resource-requests")
async def create_resource_request(req: ResourceRequestIn):
    if req.resource_type not in RESOURCE_TYPES:
        raise HTTPException(400, f"resource_type must be one of {RESOURCE_TYPES}")

    request = {
        "id": str(uuid.uuid4())[:8],
        "timestamp": time.time(),
        "status": "OPEN",  # OPEN -> OFFERED -> FULFILLED
        "offers": [],
        **req.dict(),
    }
    RESOURCE_REQUESTS.append(request)
    await manager.broadcast({"type": "new_request", "request": request})
    return {"ok": True, "request": request}


@app.get("/api/resource-requests")
async def list_resource_requests():
    return {"requests": list(reversed(RESOURCE_REQUESTS))}


@app.post("/api/resource-requests/{request_id}/offer")
async def offer_help(request_id: str, offer: OfferIn):
    request = next((r for r in RESOURCE_REQUESTS if r["id"] == request_id), None)
    if not request:
        raise HTTPException(404, "request not found")

    offer_record = {"id": str(uuid.uuid4())[:8], "timestamp": time.time(), **offer.dict()}
    request["offers"].append(offer_record)
    if request["status"] == "OPEN":
        request["status"] = "OFFERED"

    await manager.broadcast({"type": "new_offer", "request_id": request_id, "offer": offer_record, "request": request})
    return {"ok": True, "request": request}


@app.post("/api/resource-requests/{request_id}/fulfill")
async def fulfill_request(request_id: str):
    request = next((r for r in RESOURCE_REQUESTS if r["id"] == request_id), None)
    if not request:
        raise HTTPException(404, "request not found")

    request["status"] = "FULFILLED"
    await manager.broadcast({"type": "request_fulfilled", "request_id": request_id, "request": request})
    return {"ok": True, "request": request}


@app.get("/api/stats")
async def get_stats():
    return {
        "active_sos": len([a for a in SOS_ALERTS if a["status"] == "ACTIVE"]),
        "open_requests": len([r for r in RESOURCE_REQUESTS if r["status"] != "FULFILLED"]),
        "registered_users": len(USERS),
        "volunteers": len([u for u in USERS if u["role"] in ("Volunteer", "NGO", "Medical Team")]),
    }


# ---------------------------------------------------------------------------
# 3. HAZARD DETECTOR (real pixel-statistics CV heuristic)
# ---------------------------------------------------------------------------
# This is NOT a trained model - there's no time to train YOLO in 3 hours.
# It genuinely analyzes the uploaded image's color/texture distribution to
# classify the most likely hazard, which is honest, fast, and demo-able.

def analyze_image(img: Image.Image) -> dict:
    img = img.convert("RGB").resize((256, 256))
    arr = np.asarray(img).astype(np.float32)

    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

    brightness = arr.mean()
    blue_ratio = (b.mean() - ((r.mean() + g.mean()) / 2))
    red_orange_ratio = (r.mean() - b.mean()) + (r.mean() - g.mean()) * 0.3
    grayness = 255 - (np.abs(r - g).mean() + np.abs(g - b).mean() + np.abs(r - b).mean())
    # crude edge/texture measure (std of luminance gradient) -> proxy for rubble/debris
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    gx = np.diff(lum, axis=1)
    gy = np.diff(lum, axis=0)
    edge_energy = (np.abs(gx).mean() + np.abs(gy).mean())

    scores = {
        "flood": max(0.0, blue_ratio) * 1.4,
        "fire": max(0.0, red_orange_ratio) * (brightness / 180.0),
        "debris_or_damage": max(0.0, edge_energy - 8) * 1.2,
        "clear_road": max(0.0, 40 - edge_energy) * (grayness / 200.0),
    }

    total = sum(scores.values()) or 1.0
    normalized = {k: round(v / total, 3) for k, v in scores.items()}
    label = max(normalized, key=normalized.get)
    confidence = normalized[label]

    advice = {
        "flood": "Flooded road detected. Avoid this route - reroute to higher elevation.",
        "fire": "Fire / smoke signature detected. Do not proceed. Move upwind and away.",
        "debris_or_damage": "Debris or structural damage detected. Road likely blocked or unstable.",
        "clear_road": "No major hazard detected in this image. Route appears passable.",
    }

    return {
        "label": label,
        "confidence": confidence,
        "scores": normalized,
        "advice": advice[label],
    }


@app.post("/api/detect-hazard")
async def detect_hazard(file: UploadFile = File(...)):
    try:
        content = await file.read()
        img = Image.open(io.BytesIO(content))
    except Exception:
        raise HTTPException(400, "Could not read image file")

    result = analyze_image(img)
    return result


# ---------------------------------------------------------------------------
# 4. EMERGENCY CHATBOT
# ---------------------------------------------------------------------------

SYSTEM_PROMPT = (
    "You are the CrisisLink AI emergency assistant. You give short, calm, "
    "practical guidance during natural disasters (floods, fires, earthquakes, "
    "cyclones, landslides): first aid basics, survival tips, what to do right "
    "now. Keep answers under 80 words, use plain language, and if the message "
    "describes a life-threatening emergency, tell the user to contact local "
    "emergency services immediately in addition to any advice."
)

# fallback keyword responses if no OPENAI_API_KEY is configured
FALLBACK_RESPONSES = {
    "flood": "Move to higher ground immediately. Avoid walking or driving through moving water - 15cm of fast water can knock you down. Unplug electrical appliances if it's safe to do so.",
    "fire": "Get low to avoid smoke, cover your nose and mouth with a damp cloth, and move away from the fire toward open air. Do not use elevators. Call emergency services.",
    "earthquake": "Drop, cover, and hold on. Stay away from windows and heavy furniture. If outdoors, move to an open area away from buildings and power lines.",
    "first aid": "For bleeding: apply firm, direct pressure with a clean cloth. For burns: cool with running water for 10-20 minutes, don't apply ice. For breathing issues, keep the person upright and call for help.",
    "shelter": "Nearest relief camps and shelters are shown on the Risk Map tab. Bring ID, medication, and water if possible.",
    "emergency number": "In India: 112 (all-in-one emergency), 101 (fire), 108 (ambulance), 100 (police). Save these now if you haven't.",
}


def fallback_reply(message: str) -> str:
    msg = message.lower()
    for key, reply in FALLBACK_RESPONSES.items():
        if key in msg:
            return reply
    return (
        "I can help with first aid, survival tips, shelters, and emergency "
        "numbers. Try asking something like 'what do I do in a flood' or "
        "'nearest emergency number'. (Running in offline fallback mode - no "
        "OPENAI_API_KEY set.)"
    )


class ChatRequest(BaseModel):
    message: str


@app.post("/api/chat")
async def chat(req: ChatRequest):
    api_key = os.environ.get("OPENAI_API_KEY")

    if not api_key:
        return {"reply": fallback_reply(req.message), "mode": "fallback"}

    try:
        import httpx

        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": "gpt-4o-mini",
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": req.message},
                    ],
                    "max_tokens": 200,
                },
            )
            data = resp.json()
            reply = data["choices"][0]["message"]["content"]
            return {"reply": reply, "mode": "openai"}
    except Exception as e:
        return {"reply": fallback_reply(req.message), "mode": f"fallback (error: {e})"}


# ---------------------------------------------------------------------------
# Serve frontend
# ---------------------------------------------------------------------------

FRONTEND_DIR = os.path.join(os.path.dirname(__file__), "..", "frontend")

if os.path.isdir(FRONTEND_DIR):
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

    @app.get("/")
    async def root():
        return FileResponse(os.path.join(FRONTEND_DIR, "index.html"))
