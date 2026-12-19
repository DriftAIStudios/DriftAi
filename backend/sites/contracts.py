"""Strict models for the site API and for the authoring turn a planner may propose.

The turn models mirror BuilderTurn.schema.json (this package carries a copy of contracts/BuilderTurn.schema.json; a test keeps the
two identical). Unknown fields are rejected everywhere.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, field_validator

COMPOSER_LIMIT = 650  # UTF-16 units, to match the browser's String.length


def utf16_len(text: str) -> int:
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def Text(limit: int):  # noqa: N802 - reads like a type
    return Annotated[str, StringConstraints(min_length=1, max_length=limit, pattern=r"\S")]


Id = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,39}$")]
Palette = Literal["midnight", "cobalt", "paper", "sand", "plum", "coral", "slate", "forest", "butter", "rose", "ink", "ocean", "ember"]
Art = Literal["none", "geometry", "sunrise", "wheel", "arch", "petals", "studio", "leaf", "cup", "wave", "peak", "spark", "book"]
Currency = Literal["usd", "gbp", "eur", "cad", "aud", "inr", "jpy"]
Amount = Annotated[int, Field(ge=0, le=99_999)]   # whole units of the currency; the page adds these up without a script
PhotoId = Annotated[str, StringConstraints(pattern=r"^photo_[1-9][0-9]?$")]          # one of the project's own uploads, never a URL
PhotoChoice = Annotated[str, StringConstraints(pattern=r"^(none|photo_[1-9][0-9]?)$")]
Field_ = Literal["heading", "body", "caption", "title", "description", "label", "price", "note", "total"]


class Theme(Strict):
    palette: Palette
    display: Literal["serif", "sans", "mono"]
    density: Literal["compact", "regular", "airy"]
    corners: Literal["square", "soft", "round"]


class Link(Strict):
    label: Text(44)
    target: Id


class Item(Strict):
    id: Id
    title: Text(80)
    body: Text(320)


class GalleryItem(Strict):
    id: Id
    art: Art
    caption: Text(160)
    photo: Optional[PhotoId] = None     # shown instead of the artwork when present


class PricedItem(Strict):
    id: Id
    title: Text(80)
    body: Text(200)
    price: Text(24)


class Word(Strict):
    id: Id
    title: Text(40)


class Option(Strict):
    id: Id
    title: Text(60)
    amount: Amount


class Choice(Strict):
    """One question in an estimator. "one" is pick exactly one (the first is chosen to begin with); "any" is tick any number."""
    id: Id
    title: Text(60)
    mode: Literal["one", "any"]
    options: Annotated[list[Option], Field(min_length=1, max_length=6)]


class Hero(Strict):
    id: Id
    kind: Literal["hero"]
    heading: Text(110)
    body: Text(320)
    layout: Literal["split", "centered", "editorial"]
    art: Art
    link: Optional[Link]
    photo: Optional[PhotoId] = None


class TextSection(Strict):
    id: Id
    kind: Literal["text"]
    heading: Text(110)
    body: Text(720)
    layout: Literal["wide", "narrow", "columns"]
    photo: Optional[PhotoId] = None     # a picture beside the words


class Group(Strict):
    id: Id
    kind: Literal["group"]
    heading: Text(110)
    layout: Literal["cards", "rows", "steps", "tabs"]
    items: Annotated[list[Item], Field(min_length=1, max_length=8)]


class Faq(Strict):
    id: Id
    kind: Literal["faq"]
    heading: Text(110)
    items: Annotated[list[Item], Field(min_length=1, max_length=8)]


class Gallery(Strict):
    id: Id
    kind: Literal["gallery"]
    heading: Text(110)
    items: Annotated[list[GalleryItem], Field(min_length=1, max_length=6)]


class Menu(Strict):
    id: Id
    kind: Literal["menu"]
    heading: Text(110)
    items: Annotated[list[PricedItem], Field(min_length=1, max_length=12)]


class Strip(Strict):
    id: Id
    kind: Literal["strip"]
    heading: Text(110)
    items: Annotated[list[Word], Field(min_length=3, max_length=10)]


class Estimator(Strict):
    id: Id
    kind: Literal["estimator"]
    heading: Text(110)
    body: Text(240)
    currency: Currency
    groups: Annotated[list[Choice], Field(min_length=1, max_length=3)]
    total: Text(40)
    note: Text(200)
    link: Link


class Contact(Strict):
    id: Id
    kind: Literal["contact"]
    heading: Text(110)
    body: Text(720)


class Cta(Strict):
    id: Id
    kind: Literal["cta"]
    heading: Text(110)
    body: Text(240)
    link: Link


Section = Annotated[Union[Hero, TextSection, Group, Faq, Gallery, Menu, Strip, Estimator, Contact, Cta], Field(discriminator="kind")]


class Page(Strict):
    id: Id
    label: Text(36)
    title: Text(72)
    description: Text(170)
    sections: Annotated[list[Section], Field(min_length=1, max_length=12)]


class Document(Strict):
    schemaVersion: Literal[1]
    name: Text(80)
    theme: Theme
    pages: Annotated[list[Page], Field(min_length=1, max_length=6)]


class ReplaceText(Strict):
    op: Literal["replaceText"]
    target: Id
    field: Field_
    value: Text(720)


class RenameSite(Strict):
    op: Literal["renameSite"]
    name: Text(80)


class SetTheme(Strict):
    op: Literal["setTheme"]
    theme: Theme


class InsertSection(Strict):
    op: Literal["insertSection"]
    page: Id
    after: Optional[Id]
    section: Section


class MoveSection(Strict):
    op: Literal["moveSection"]
    target: Id
    after: Optional[Id]


class RemoveSection(Strict):
    op: Literal["removeSection"]
    target: Id


class ReplaceArt(Strict):
    op: Literal["replaceArt"]
    target: Id
    art: Art


class SetPhoto(Strict):
    """Place one of the project's photos on a hero, a text section or a gallery item, or take it off with "none"."""
    op: Literal["setPhoto"]
    target: Id
    photo: PhotoChoice


class SetAmount(Strict):
    op: Literal["setAmount"]
    target: Id
    amount: Amount


Change = Annotated[Union[ReplaceText, RenameSite, SetTheme, InsertSection, MoveSection, RemoveSection, ReplaceArt, SetAmount, SetPhoto], Field(discriminator="op")]
Assumptions = Annotated[list[Text(180)], Field(max_length=10)]


class CreateTurn(Strict):
    kind: Literal["create"]
    document: Document
    assumptions: Assumptions


class EditTurn(Strict):
    kind: Literal["edit"]
    operations: Annotated[list[Change], Field(min_length=1, max_length=12)]
    assumptions: Assumptions


class AnswerTurn(Strict):
    kind: Literal["answer"]
    answer: Text(800)
    evidence: Annotated[list[Id], Field(max_length=12)]


class ClarifyTurn(Strict):
    kind: Literal["clarify"]
    question: Text(240)


class UnsupportedTurn(Strict):
    kind: Literal["unsupported"]
    reason: Literal["scope", "external_action", "insufficient_permission", "unsafe_request"]


BuilderTurn = Annotated[Union[CreateTurn, EditTurn, AnswerTurn, ClarifyTurn, UnsupportedTurn], Field(discriminator="kind")]
_turn = TypeAdapter(BuilderTurn)
_document = TypeAdapter(Document)


def parse_turn(raw: Any):
    """Validate an untrusted turn. Raises pydantic.ValidationError."""
    return _turn.validate_python(raw)


def parse_document(raw: Any) -> Document:
    return _document.validate_python(raw)


# ───────── API requests ─────────

Opaque = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
ClientMessageId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{4,64}$")]


class CreateProject(Strict):
    displayName: Optional[Annotated[str, StringConstraints(min_length=1, max_length=80, pattern=r"\S")]] = None
    consentVersion: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{1,32}$")]


class _TurnBase(Strict):
    clientMessageId: ClientMessageId
    baseVersion: Optional[Opaque]
    expectedRevision: Annotated[int, Field(ge=0, le=1_000_000)]


class MessageTurn(_TurnBase):
    message: str
    selectedNodeId: Optional[Id] = None
    replyTo: Optional[Opaque] = None

    @field_validator("message")
    @classmethod
    def _bounded(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("message is empty")
        if utf16_len(value) > COMPOSER_LIMIT:
            raise ValueError(f"message is longer than {COMPOSER_LIMIT} characters")
        return value


class LiteralEdit(Strict):
    node: Id
    field: Field_
    text: Text(720)


class LiteralEditTurn(_TurnBase):
    """Edit by message. The replacement text is applied directly and never sent to a model."""
    edit: LiteralEdit


class PlacePhoto(Strict):
    node: Id
    photo: PhotoChoice


class PlacePhotoTurn(_TurnBase):
    """Put one of the draft's photos on a part of the page, or take it off. Applied directly and never sent to a model."""
    place: PlacePhoto


class AddPhoto(Strict):
    """One photo, already resized and re-encoded as JPEG by the browser. The server checks and rewrites it again."""
    description: Text(120)
    data: Annotated[str, StringConstraints(min_length=64, max_length=(400 * 1024 * 4) // 3 + 2048, pattern=r"^[A-Za-z0-9+/]+={0,2}$")]


class Restore(Strict):
    targetVersion: Opaque
    expectedHead: Opaque
    expectedRevision: Annotated[int, Field(ge=1, le=1_000_000)]


class DeleteProject(Strict):
    confirm: Literal["delete"]
    expectedRevision: Annotated[int, Field(ge=0, le=1_000_000)]


def parse_submit(raw: Any):
    if isinstance(raw, dict) and "edit" in raw:
        return LiteralEditTurn.model_validate(raw)
    if isinstance(raw, dict) and "place" in raw:
        return PlacePhotoTurn.model_validate(raw)
    return MessageTurn.model_validate(raw)


# ───────── API responses that the client validates field by field ─────────

JobState = Literal["queued", "planning", "rendering", "validating", "ready", "answered", "needs_input", "unsupported",
                   "failed", "cancelled", "conflict", "retry_wait", "cancel_requested"]
Origin = Literal["fixture", "provider", "direct_edit", "restore", "system"]
TERMINAL = ("ready", "answered", "needs_input", "unsupported", "failed", "cancelled", "conflict")
ACTIVE = ("queued", "planning", "rendering", "validating", "retry_wait", "cancel_requested")


class Accepted(BaseModel):
    jobId: str
    messageId: str
    state: JobState
    cursor: int
    baseVersion: Optional[str]


class Event(BaseModel):
    seq: int
    stage: str
    label: str
    attempt: int
    at: str


class JobStatus(BaseModel):
    jobId: str
    state: JobState
    terminal: bool
    origin: Optional[Origin]
    events: list[Event]
    cursor: int
    snapshot: bool
    retryAfterMs: Optional[int]
    reply: Optional[str]
    replyMessageId: Optional[str]
    versionId: Optional[str]
    headVersion: Optional[str]
    revision: int
    published: Literal[False]
    error: Optional[dict]
