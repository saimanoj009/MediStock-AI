from typing import Literal
from pydantic import BaseModel, Field, field_validator


class SimulationRequest(BaseModel):
    demand_multiplier: float = Field(default=1.0, ge=0.1, le=5.0)
    extra_supplier_delay_days: int = Field(default=0, ge=0, le=90)
    facility_id: int | None = Field(default=None, gt=0)


class TransferDecision(BaseModel):
    decision: Literal["approve", "reject"]
    reviewer: str = Field(default="Demo reviewer", min_length=2, max_length=80)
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
