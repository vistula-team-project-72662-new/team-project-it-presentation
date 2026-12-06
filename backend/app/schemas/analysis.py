from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


AnalysisType = Literal["json", "http_status", "api_response"]


class AnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: AnalysisType
    payload: dict[str, Any]


class Finding(BaseModel):
    title: str
    details: str
    severity: Literal["low", "medium", "high"]


class AnalysisResult(BaseModel):
    summary: str
    detected_format: str | None = None
    root_type: str | None = None
    status_code: int | None = None
    key_findings: list[Finding] = Field(default_factory=list)
    possible_causes: list[str] = Field(default_factory=list)
    recommended_actions: list[str] = Field(default_factory=list)
    diagnostic_commands: list[str] = Field(default_factory=list)
    caveats: str | None = None
