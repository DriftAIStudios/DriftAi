"""Drift API."""

import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

import bots  # noqa: E402
import db  # noqa: E402
import engine  # noqa: E402
import llm  # noqa: E402
import templates  # noqa: E402
from models import BriefRequest, ChatReply, ChatRequest, CompareRequest, Memo, SimulateRequest  # noqa: E402


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.start()
    yield
    db.stop()


app = FastAPI(title="Drift API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")],
    allow_methods=["GET", "POST"],
    allow_headers=["content-type"],
    expose_headers=["X-Reply-Source", "X-Memo-Source", "X-Llm-Opinions"],
)


@app.get("/health")
def health() -> dict:
    """What is configured. It does not test the connections."""
    return {"ok": True, "saving": db.enabled(), "llm": llm.provider()}


@app.get("/api/templates")
def get_templates() -> list[dict]:
    return templates.listing()


@app.post("/api/simulate")
def post_simulate(body: SimulateRequest, background: BackgroundTasks) -> dict:
    result = engine.simulate(body.inputs)
    if body.save and db.enabled():  # runs after the response is sent
        background.add_task(db.save_plan, body.session_id, body.business_type, body.plan_label, body.inputs.model_dump(), result)
    return {"business_type": body.business_type, "plan_label": body.plan_label, **result}


@app.post("/api/compare")
def post_compare(body: CompareRequest) -> dict:
    result = engine.compare(body.plan_a.inputs, body.plan_b.inputs)
    for key in ("plan_a", "plan_b"):
        result[key] = {"plan_label": getattr(body, key).plan_label, **result[key]}
    return result


@app.get("/api/bots")
def get_bots() -> list[dict]:
    return bots.registry()


# The business name goes no further than these two functions: not to the LLM, and not to the database.

@app.post("/api/bots/chat")
async def post_chat(body: ChatRequest, response: Response, background: BackgroundTasks) -> ChatReply:
    message = bots.redact(body.message, body.business_name)
    reply, source = await bots.chat(body.bot_id, message, body.current_inputs)
    response.headers["X-Reply-Source"] = source
    if db.enabled():
        background.add_task(db.save_message, body.session_id, reply.bot_id, message, reply.reply, body.current_inputs.model_dump())
    return reply


@app.post("/api/decision-brief")
async def post_decision_brief(body: BriefRequest, response: Response, background: BackgroundTasks) -> Memo:
    memo, source, by_llm = await bots.council(body.plan_a_inputs, body.plan_b_inputs)
    response.headers["X-Memo-Source"] = source
    response.headers["X-Llm-Opinions"] = str(by_llm)
    if db.enabled():
        background.add_task(db.save_brief, body.session_id, memo.model_dump())
    return memo
