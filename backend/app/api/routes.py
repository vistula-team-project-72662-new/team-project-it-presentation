import json
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query

from app.core.config import get_settings
from app.core.diagnostics import log_trace
from app.core.errors import ConfigurationError
from app.core.security import create_guest_token, mask_secrets, token_hash, valid_guest_token
from app.database.client import get_supabase
from app.schemas.analysis import AnalysisRequest, AnalysisResult
from app.services.ai import GeminiAnalyzer, get_analyzer


router = APIRouter()
MAX_INPUT_CHARS = 20_000
SESSION_DAYS = 30


class APIError(Exception):
    def __init__(self, status_code: int, code: str, message: str):
        self.status_code = status_code
        self.code = code
        self.message = message


def _serialize_payload(request: AnalysisRequest) -> str:
    payload = request.payload
    if request.type == "json":
        if set(payload) != {"content"}:
            raise APIError(400, "INVALID_INPUT", "payload must contain only content.")
        content = payload.get("content")
        if not isinstance(content, str):
            raise APIError(400, "INVALID_INPUT", "payload.content must be a string.")
        raw = content
    elif request.type == "http_status":
        if set(payload) != {"status_code", "context"}:
            raise APIError(400, "INVALID_INPUT", "payload must contain status_code and context.")
        status_code = payload.get("status_code")
        if not isinstance(status_code, int) or not 100 <= status_code <= 599:
            raise APIError(400, "INVALID_INPUT", "status_code must be between 100 and 599.")
        if not isinstance(payload.get("context"), str):
            raise APIError(400, "INVALID_INPUT", "payload.context must be a string.")
        raw = json.dumps(payload, ensure_ascii=False)
    else:
        if set(payload) != {"status_code", "content_type", "body"}:
            raise APIError(400, "INVALID_INPUT", "payload must contain status_code, content_type and body.")
        status_code = payload.get("status_code")
        if not isinstance(status_code, int) or not 100 <= status_code <= 599:
            raise APIError(400, "INVALID_INPUT", "status_code must be between 100 and 599.")
        if not isinstance(payload.get("content_type"), str):
            raise APIError(400, "INVALID_INPUT", "payload.content_type must be a string.")
        if not isinstance(payload.get("body"), str):
            raise APIError(400, "INVALID_INPUT", "payload.body must be a string.")
        raw = json.dumps(payload, ensure_ascii=False)

    if len(raw) > MAX_INPUT_CHARS:
        raise APIError(413, "INPUT_TOO_LARGE", "Input must not exceed 20000 characters.")
    if request.type == "json":
        return mask_secrets(raw)
    return mask_secrets(json.dumps(_mask_strings(payload), ensure_ascii=False))


def _mask_strings(value: Any) -> Any:
    if isinstance(value, str):
        return mask_secrets(value)
    if isinstance(value, list):
        return [_mask_strings(item) for item in value]
    if isinstance(value, dict):
        return {key: _mask_strings(item) for key, item in value.items()}
    return value


def _require_session(
    authorization: str | None = Header(default=None),
    db: Any = Depends(get_supabase),
) -> dict[str, Any]:
    settings = get_settings()
    if not settings.session_secret or not authorization:
        raise APIError(401, "INVALID_SESSION", "Guest session is invalid or expired.")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token or not valid_guest_token(token, settings.session_secret):
        raise APIError(401, "INVALID_SESSION", "Guest session is invalid or expired.")

    rows = db.table("guest_sessions").select("id,created_at,expires_at").eq("token_hash", token_hash(token)).limit(1).execute().data
    if not rows:
        raise APIError(401, "INVALID_SESSION", "Guest session is invalid or expired.")
    session = rows[0]
    expires_at = datetime.fromisoformat(session["expires_at"].replace("Z", "+00:00"))
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= datetime.now(timezone.utc):
        raise APIError(401, "INVALID_SESSION", "Guest session is invalid or expired.")
    return session


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.post("/sessions")
def create_session(db: Any = Depends(get_supabase)) -> dict[str, str]:
    settings = get_settings()
    if not settings.session_secret:
        raise ConfigurationError("Set SESSION_SECRET in backend/.env.")
    token = create_guest_token(settings.session_secret)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=SESSION_DAYS)
    try:
        db.table("guest_sessions").insert(
            {"token_hash": token_hash(token), "expires_at": expires_at.isoformat()}
        ).execute()
    except Exception as error:
        log_trace(error, "Supabase session insert failed")
        raise APIError(
            503,
            "SUPABASE_ERROR",
            "Supabase rejected the session write. Check the service_role table grants and migration.",
        ) from error
    return {"token": token, "expires_at": expires_at.isoformat().replace("+00:00", "Z")}


@router.get("/session")
def get_session(session: dict[str, Any] = Depends(_require_session)) -> dict[str, Any]:
    return {"id": session["id"], "created_at": session["created_at"], "expires_at": session["expires_at"]}


@router.delete("/session")
def delete_session(session: dict[str, Any] = Depends(_require_session), db: Any = Depends(get_supabase)) -> dict[str, bool]:
    db.table("guest_sessions").delete().eq("id", session["id"]).execute()
    return {"deleted": True}


@router.post("/analyses")
def create_analysis(
    request: AnalysisRequest,
    session: dict[str, Any] = Depends(_require_session),
    db: Any = Depends(get_supabase),
    analyzer: GeminiAnalyzer = Depends(get_analyzer),
) -> dict[str, Any]:
    input_data = _serialize_payload(request)
    result = analyzer.analyze(request.type, input_data)
    saved = db.table("api_analyses").insert(
        {
            "session_id": session["id"],
            "type": request.type,
            "input_data": input_data,
            "result": result.model_dump(mode="json"),
        }
    ).execute().data[0]
    return {"id": saved["id"], "type": saved["type"], "result": saved["result"], "created_at": saved["created_at"]}


@router.get("/analyses")
def list_analyses(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    session: dict[str, Any] = Depends(_require_session),
    db: Any = Depends(get_supabase),
) -> dict[str, Any]:
    rows = (
        db.table("api_analyses")
        .select("id,type,input_data,result,created_at")
        .eq("session_id", session["id"])
        .order("created_at", desc=True)
        .range(offset, offset + limit)
        .execute()
        .data
    )
    items = [
        {
            "id": row["id"],
            "type": row["type"],
            "input_preview": row["input_data"][:160],
            "summary": row["result"].get("summary", ""),
            "created_at": row["created_at"],
        }
        for row in rows[:limit]
    ]
    return {"items": items, "limit": limit, "offset": offset, "has_more": len(rows) > limit}


@router.get("/analyses/{analysis_id}")
def get_analysis(
    analysis_id: UUID,
    session: dict[str, Any] = Depends(_require_session),
    db: Any = Depends(get_supabase),
) -> dict[str, Any]:
    rows = (
        db.table("api_analyses")
        .select("id,type,input_data,result,created_at")
        .eq("id", str(analysis_id))
        .eq("session_id", session["id"])
        .limit(1)
        .execute()
        .data
    )
    if not rows:
        raise APIError(404, "ANALYSIS_NOT_FOUND", "Analysis was not found.")
    row = rows[0]
    return {"id": row["id"], "type": row["type"], "input_data": row["input_data"], "result": row["result"], "created_at": row["created_at"]}


@router.delete("/analyses/{analysis_id}")
def delete_analysis(
    analysis_id: UUID,
    session: dict[str, Any] = Depends(_require_session),
    db: Any = Depends(get_supabase),
) -> dict[str, bool]:
    rows = (
        db.table("api_analyses")
        .delete()
        .eq("id", str(analysis_id))
        .eq("session_id", session["id"])
        .select("id")
        .execute()
        .data
    )
    if not rows:
        raise APIError(404, "ANALYSIS_NOT_FOUND", "Analysis was not found.")
    return {"deleted": True}


@router.delete("/history")
def delete_history(
    session: dict[str, Any] = Depends(_require_session),
    db: Any = Depends(get_supabase),
) -> dict[str, int]:
    rows = db.table("api_analyses").delete().eq("session_id", session["id"]).select("id").execute().data
    return {"deleted_count": len(rows or [])}
