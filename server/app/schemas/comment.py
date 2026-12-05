import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field


class CommentIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    body: Annotated[str, Field(min_length=1, max_length=2000)]
    mentions: Annotated[list[uuid.UUID], Field(max_length=20)] = []


class MentionOut(BaseModel):
    user_id: uuid.UUID
    name: str


class CommentOut(BaseModel):
    id: uuid.UUID
    author_id: uuid.UUID | None
    author_name: str
    body: str | None
    mentions: list[MentionOut]
    created_at: datetime
    edited_at: datetime | None
    deleted: bool
    can_edit: bool
    can_delete: bool
