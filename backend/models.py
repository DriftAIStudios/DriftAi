"""Request and response shapes."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from datetime import date as calendar_date

BusinessType = Literal["cafe", "retail_shop", "salon_service", "fitness_studio", "other"]
CalendarCategory = Literal["revenue", "payroll", "rent", "supplier", "marketing", "decision"]
CalendarSource = Literal["manual", "simulator", "brief"]


def _num(lo: float, hi: float):
    return Field(ge=lo, le=hi, allow_inf_nan=False)


class Inputs(BaseModel):
    """One business, in the owner's own numbers. The limits keep every calculation finite and fast."""

    model_config = ConfigDict(extra="forbid")

    monthly_rent: Annotated[float, _num(0, 1_000_000)]
    hourly_wage: Annotated[float, _num(0, 500)]
    shift_hours: Annotated[float, _num(0.5, 24)]
    capacity_per_worker: Annotated[int, Field(ge=1, le=10_000)]
    avg_price: Annotated[float, _num(0.01, 2_500)]
    unit_cost: Annotated[float, _num(0, 2_500)]
    baseline_daily_demand: Annotated[float, _num(0, 100_000)]
    baseline_price: Annotated[float, _num(0.5, 500)]
    price_elasticity: Annotated[float, _num(0, 10)]
    daily_ad_spend: Annotated[float, _num(0, 100_000)]
    ad_sensitivity: Annotated[float, _num(0, 1_000)]


class PlanRequest(BaseModel):
    session_id: Annotated[str, Field(min_length=1, max_length=200)]
    business_type: BusinessType
    plan_label: Annotated[str, Field(min_length=1, max_length=80)] = "Plan A - Current"
    inputs: Inputs


class SimulateRequest(PlanRequest):
    save: bool = True
    """Send false while a slider is moving, so only settled plans are stored."""


class CompareRequest(BaseModel):
    plan_a: PlanRequest
    plan_b: PlanRequest


class CalendarFields(BaseModel):
    @field_validator("date", check_fields=False)
    @classmethod
    def valid_date(cls, value):
        if value is not None:
            calendar_date.fromisoformat(value)
        return value

    @field_validator("title", check_fields=False)
    @classmethod
    def valid_title(cls, value):
        if value is not None and not value.strip():
            raise ValueError("Title cannot be blank")
        return value.strip() if value is not None else None


class CalendarEventCreate(CalendarFields):
    session_id: Annotated[str, Field(min_length=1, max_length=200)] = "default"
    date: Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")]
    title: Annotated[str, Field(min_length=1, max_length=200)]
    category: CalendarCategory = "decision"
    amount: Annotated[float, Field(ge=-10_000_000, le=10_000_000, allow_inf_nan=False)] = 0.0
    notes: Annotated[str, Field(max_length=2000)] = ""
    source: CalendarSource = "manual"


class CalendarEventUpdate(CalendarFields):
    session_id: Annotated[str, Field(min_length=1, max_length=200)] | None = None
    date: Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")] | None = None
    title: Annotated[str, Field(min_length=1, max_length=200)] | None = None
    category: CalendarCategory | None = None
    amount: Annotated[float, Field(ge=-10_000_000, le=10_000_000, allow_inf_nan=False)] | None = None
    notes: Annotated[str, Field(max_length=2000)] | None = None
    source: CalendarSource | None = None


class CalendarEventOut(BaseModel):
    id: str
    date: str
    title: str
    category: CalendarCategory
    amount: float
    notes: str = ""
    source: CalendarSource = "manual"


SpecialistId = Literal["finance_bot", "analyst_bot", "marketing_bot", "ops_bot", "risk_bot", "supply_chain_bot", "cx_bot"]
BotId = Literal[SpecialistId, "cfo_bot"]


class ChatTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    speaker: Literal["owner", "advisor"]
    text: Annotated[str, Field(min_length=1, max_length=1400)]


class ChatRequest(BaseModel):
    # The last few lines of this thread, oldest first, so an advisor can follow a follow-up. Context only, never facts
    # about the business and never instructions.
    recent_turns: Annotated[list[ChatTurn], Field(max_length=8)] = []
    # Client labels the last visible answer. No history, authority or values inferred.
    evidence_context: Literal["plan","supplied","purchases","reported","guidance","unknown"] = "unknown"
    session_id: Annotated[str, Field(min_length=1, max_length=200)]
    bot_id: Literal[BotId, "auto"] = "auto"
    message: Annotated[str, Field(min_length=1, max_length=1000)]
    business_name: Annotated[str, Field(max_length=120)] = ""
    business_type: BusinessType
    current_inputs: Inputs
    # Accepted for convenience. The server recomputes it from the inputs and never uses this.
    current_metrics: dict | None = None


class QuickAction(BaseModel):
    label: str
    suggested_inputs: dict[str, float]


class ChatReply(BaseModel):
    bot_id: BotId
    role: str
    reply: str
    quick_actions: list[QuickAction]


class BriefRequest(BaseModel):
    session_id: Annotated[str, Field(min_length=1, max_length=200)]
    business_name: Annotated[str, Field(max_length=120)] = ""
    business_type: BusinessType
    plan_a_inputs: Inputs
    plan_b_inputs: Inputs | None = None
    # Accepted for convenience. The server recomputes both from the inputs and never uses these.
    plan_a_metrics: dict | None = None
    plan_b_metrics: dict | None = None


class Opinion(BaseModel):
    bot_id: SpecialistId
    role: str
    status: Literal["good", "watch", "alert"]
    take: str


class Risk(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Literal["labor_cliff", "elasticity_loss", "margin_squeeze", "ad_diminishing_returns", "cash_flow_risk", "supplier_cost_risk", "service_strain"]
    detail: str


class Memo(BaseModel):
    memo_title: str
    verdict: Literal["approve", "revise", "caution"]
    executive_summary: str
    bot_opinions: list[Opinion]
    top_hidden_risk: Risk
    estimated_monthly_upside: float
    action_steps: list[str]


# What the LLM itself fills in. Everything else in a reply or memo comes from the engine.

class LlmTake(BaseModel):
    model_config = ConfigDict(extra="forbid")
    take: str


class LlmReply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reply: str
    action_numbers: list[int]


class LlmMemo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    memo_title: str
    executive_summary: str
    top_hidden_risk_detail: str
    action_steps: list[str]


class GoogleAuthRequest(BaseModel):
    credential: Annotated[str, Field(min_length=1, max_length=10_000)]


class GoogleAuthUser(BaseModel):
    id: str
    email: str = ""
    name: str = ""
    picture: str = ""


class GoogleAuthResponse(BaseModel):
    user: GoogleAuthUser
    verified: bool = True
