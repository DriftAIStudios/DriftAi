"""Drift API: POST /api/simulate and POST /api/diagnose."""

import logging
import os
import time
from collections import deque
from threading import Lock
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import coach
from engine import RANGES, simulate

log = logging.getLogger("uvicorn.error")
app = FastAPI(title="Drift API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("DRIFT_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(","),
    allow_methods=["POST"],
    allow_headers=["content-type"],
)


def _within(key: str):
    return Field(ge=RANGES[key]["min"], le=RANGES[key]["max"], allow_inf_nan=False)


class Levers(BaseModel):
    price: Annotated[float, _within("price")]
    adSpend: Annotated[float, _within("adSpend")]
    wage: Annotated[float, _within("wage")]


class SimulateRequest(BaseModel):
    scenario: Literal["cafe", "supply", "runway"]
    levers: Levers


class PastMove(BaseModel):
    levers: Levers
    profit: Annotated[float, Field(allow_inf_nan=False)]


class DiagnoseRequest(SimulateRequest):
    history: Annotated[list[PastMove], Field(max_length=5)] = []


@app.post("/api/simulate")
def post_simulate(body: SimulateRequest) -> dict:
    return simulate(body.scenario, body.levers.model_dump())


# Every diagnosis is a paid Claude call, so cap them for the whole server.
PER_MINUTE = int(os.environ.get("DRIFT_DIAGNOSES_PER_MINUTE", "20"))
_calls: deque[float] = deque()
_lock = Lock()


@app.post("/api/diagnose")
def post_diagnose(body: DiagnoseRequest) -> dict:
    with _lock:
        now = time.monotonic()
        while _calls and now - _calls[0] > 60:
            _calls.popleft()
        if len(_calls) >= PER_MINUTE:
            raise HTTPException(429, "The coach is busy. Try again in a minute.")
        _calls.append(now)
    try:
        return coach.ask(body.scenario, body.levers.model_dump(), [m.model_dump() for m in body.history])
    except coach.CoachUnavailable as e:
        log.warning("diagnose failed: %s (%r)", e, e.__cause__)
        raise HTTPException(503, str(e)) from e
