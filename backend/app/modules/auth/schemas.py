"""Pydantic request and response models of the `auth` module. Owner: Yosr.

JSON field names are camelCase (contract section 4); Python attributes are snake_case.
"""

from __future__ import annotations

import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from pydantic.alias_generators import to_camel
from pydantic_core import PydanticCustomError

Language = Literal["en", "tr"]


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class RegisterRequest(CamelModel):
    full_name: str
    email: EmailStr
    password: str = Field(min_length=8)  # D7: at least 8 characters, nothing else

    @field_validator("full_name")
    @classmethod
    def _name_not_blank(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value:
            # "missing" -> fields.fullName = REQUIRED, like a missing field.
            raise PydanticCustomError("missing", "Full name is required")
        return value


class RegisterResponse(CamelModel):
    email: str
    status: Literal["pending"] = "pending"


class TokenRequest(CamelModel):
    token: str


class EmailRequest(CamelModel):
    email: EmailStr


class LoginRequest(CamelModel):
    email: EmailStr
    password: str


class ResetPasswordRequest(CamelModel):
    token: str
    password: str = Field(min_length=8)


class UpdateMeRequest(CamelModel):
    language: Language | None = None


class UserOut(CamelModel):
    id: uuid.UUID
    email: str
    full_name: str
    role: Literal["student", "instructor"]
    language: Language

    @classmethod
    def of(cls, user) -> UserOut:
        return cls(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            role=user.role,
            language=user.language,
        )
