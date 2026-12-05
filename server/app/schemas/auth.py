import re
import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field, StringConstraints

from app.models.membership import Role


def _check_password(value: str) -> str:
    if not 8 <= len(value) <= 72:
        raise ValueError("Password must be 8 to 72 characters.")
    if not re.search(r"[A-Za-z]", value) or not re.search(r"\d", value):
        raise ValueError("Password must include at least one letter and one number.")
    return value


Password = Annotated[str, AfterValidator(_check_password)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
OrgName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
Email = Annotated[EmailStr, AfterValidator(lambda e: e.strip().lower())]


class RegisterIn(BaseModel):
    name: Name
    email: Email
    organization_name: OrgName
    password: Password


class LoginIn(BaseModel):
    email: Email
    password: Annotated[str, Field(min_length=1, max_length=128)]


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    email: str


class OrgOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    slug: str


class MembershipOut(BaseModel):
    organization: OrgOut
    role: Role


class ActiveOrgOut(OrgOut):
    role: Role


class MeOut(BaseModel):
    user: UserOut
    memberships: list[MembershipOut]
    active_organization: ActiveOrgOut


class SessionOut(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105
    expires_in: int
    me: MeOut


class MemberOut(BaseModel):
    user_id: uuid.UUID
    name: str
    email: str
    role: Role
    joined_at: datetime
