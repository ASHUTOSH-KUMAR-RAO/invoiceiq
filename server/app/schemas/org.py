import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.membership import Role
from app.schemas.auth import Email, Name, OrgName, Password


class OrgDetailOut(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    created_at: datetime
    role: Role
    member_count: int


class OrgUpdateIn(BaseModel):
    name: OrgName


class RoleUpdateIn(BaseModel):
    role: Role


class InvitationCreateIn(BaseModel):
    email: Email
    role: Role


class InvitationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    email: str
    role: Role
    expires_at: datetime
    created_at: datetime


class InvitationCreatedOut(BaseModel):
    invitation: InvitationOut
    invite_link: str


class InvitationTokenIn(BaseModel):
    token: str


class InvitationPreviewOut(BaseModel):
    email: str
    organization_name: str
    role: Role
    account_exists: bool


class InvitationAcceptIn(BaseModel):
    token: str
    name: Name | None = None
    password: Password | None = None
