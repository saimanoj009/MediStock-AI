from datetime import datetime
from typing import Literal
from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

RoleLiteral = Literal["admin", "manager", "staff"]


class SimulationRequest(BaseModel):
    demand_multiplier: float = Field(default=1.0, ge=0.1, le=5.0)
    extra_supplier_delay_days: int = Field(default=0, ge=0, le=90)
    facility_id: int | None = Field(default=None, gt=0)


class TransferDecision(BaseModel):
    decision: Literal["approve", "reject"]
    reviewer: str = Field(default="Reviewer", min_length=2, max_length=80)
    notes: str | None = Field(default=None, max_length=300)

    @field_validator("reviewer")
    @classmethod
    def validate_reviewer(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Reviewer name must contain at least 2 non-whitespace characters.")
        return cleaned

    @field_validator("notes")
    @classmethod
    def clean_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserCreateRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: RoleLiteral = "staff"
    facility_id: int | None = Field(default=None, gt=0)
    is_active: bool = True

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must contain at least 2 non-whitespace characters.")
        return cleaned

    @model_validator(mode="after")
    def validate_facility_for_role(self):
        if self.role in ("manager", "staff") and self.facility_id is None:
            raise ValueError("Facility assignment is required for manager and staff accounts.")
        return self


class UserUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    role: RoleLiteral | None = None
    facility_id: int | None = Field(default=None, gt=0)
    is_active: bool | None = None

    @field_validator("full_name")
    @classmethod
    def clean_optional_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must contain at least 2 non-whitespace characters.")
        return cleaned


class UserOut(BaseModel):
    id: int
    full_name: str
    email: str
    role: str
    facility_id: int | None
    facility_name: str | None = None
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None = None
