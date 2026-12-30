"""All edit points are integer 30-fps frames. Endpoints are exclusive."""

from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

FPS = 30
MIN_FRAMES = 6
MAX_LINES = 32
MAX_CLIPS = 100
MAX_SECONDS = 3600
Id = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Query = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Ratio = Literal["16:9", "9:16", "1:1"]


def uid() -> str:
    return uuid4().hex


class EditError(Exception):
    """An actionable error that can be shown directly in the local editor."""

    def __init__(self, message: str, status: int = 400):
        self.status = status
        super().__init__(message)


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Media(Record):
    id: Id
    name: str
    frames: int
    width: int
    height: int
    audio: bool
    tiles: int
    scenes: int
    digest: str
    sample: bool = False


class Clip(Record):
    id: Id = Field(default_factory=uid)
    media: Id
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    query: Query
    # Offset as a percent of the available crop travel, matching CSS object-position.
    crop_x: int = Field(default=50, ge=0, le=100)
    crop_y: int = Field(default=50, ge=0, le=100)
    score: float | None = Field(default=None, ge=-1, le=1)
    warning: Literal["weak", "reuse", "short", "review"] | None = None

    @model_validator(mode="after")
    def check_range(self):
        if self.end - self.start < MIN_FRAMES:
            raise ValueError("镜头不能短于 0.2 秒")
        return self


class Document(Record):
    name: Name
    script: str = Field(default="", max_length=4000)
    seconds: int = Field(default=4, ge=1, le=12)
    ratio: Ratio = "16:9"
    music: int = Field(default=0, ge=0, le=100)
    original: int = Field(default=100, ge=0, le=100)
    clips: list[Clip] = Field(default_factory=list, max_length=MAX_CLIPS)

    def check(self, media: list[Media]):
        durations = {m.id: m.frames for m in media}
        if any(c.end > durations.get(c.media, 0) for c in self.clips):
            raise EditError("原片不存在或选段超出了原片时长，请刷新工程。", 409)
        if len({c.id for c in self.clips}) != len(self.clips):
            raise EditError("镜头编号重复。")
        if self.frames > MAX_SECONDS * FPS:
            raise EditError("时间线不能超过 60 分钟。")

    @property
    def frames(self):
        return sum(clip.end - clip.start for clip in self.clips)


class NewProject(Record):
    name: Name
    demo: bool = False


class Project(Record):
    id: Id = Field(default_factory=uid)
    revision: int = 0
    demo: bool = False
    doc: Document
    media: list[Media] = Field(default_factory=list)


class Save(Record):
    revision: int
    doc: Document


class Match(Record):
    queries: list[Query] = Field(min_length=1, max_length=MAX_LINES)
    frames: int = Field(ge=MIN_FRAMES, le=MAX_SECONDS * FPS)
    excluded: list[Id] = Field(default_factory=list)


class Export(Record):
    doc: Document
    resolution: Literal[720, 1080] = 1080


class Reframe(Record):
    clip: Clip
    ratio: Ratio
    subject: Query


class Brief(Record):
    idea: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]
    seconds: int = Field(default=4, ge=1, le=12)
    excluded: list[Id] = Field(default_factory=list)
