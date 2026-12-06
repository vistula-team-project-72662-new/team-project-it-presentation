from threading import Lock
import time

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.routes import APIError, router
from app.core.config import get_settings
from app.core.diagnostics import log_trace
from app.core.errors import ConfigurationError


class RateLimiter:
    def __init__(self) -> None:
        self._windows: dict[str, tuple[float, int]] = {}
        self._lock = Lock()

    def allow(self, key: str, limit: int) -> bool:
        now = time.monotonic()
        with self._lock:
            start, count = self._windows.get(key, (now, 0))
            if now - start >= 60:
                start, count = now, 0
            if count >= limit:
                self._windows[key] = (start, count)
                return False
            self._windows[key] = (start, count + 1)
            return True


rate_limiter = RateLimiter()
app = FastAPI(title="API Assistant", version="1.0.0")
settings = get_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_origin_regex=(
        r"^(?:https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?"
        r"|https://[a-zA-Z0-9-]+\.github\.io)$"
    ),
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def apply_rate_limit(request: Request, call_next):
    if request.url.path.startswith("/api/v1"):
        client_ip = request.client.host if request.client else "unknown"
        if not rate_limiter.allow(client_ip, get_settings().rate_limit):
            return JSONResponse(
                status_code=429,
                content={"error": {"code": "RATE_LIMITED", "message": "Too many requests. Try again later."}},
            )
    try:
        return await call_next(request)
    except Exception as error:
        log_trace(error, "Unhandled request error")
        return JSONResponse(
            status_code=500,
            content={"error": {"code": "INTERNAL_ERROR", "message": "The server could not complete the request."}},
        )


@app.exception_handler(APIError)
async def api_error_handler(request: Request, error: APIError) -> JSONResponse:
    return JSONResponse(
        status_code=error.status_code,
        content={"error": {"code": error.code, "message": error.message}},
    )


@app.exception_handler(ConfigurationError)
async def configuration_error_handler(request: Request, error: ConfigurationError) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"error": {"code": "CONFIGURATION_ERROR", "message": error.message}},
    )


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, error: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=400,
        content={"error": {"code": "INVALID_REQUEST", "message": "Request fields are invalid."}},
    )


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(request: Request, error: StarletteHTTPException) -> JSONResponse:
    code = "NOT_FOUND" if error.status_code == 404 else "HTTP_ERROR"
    message = "Endpoint was not found." if error.status_code == 404 else "Request could not be completed."
    return JSONResponse(status_code=error.status_code, content={"error": {"code": code, "message": message}})


app.include_router(router, prefix="/api/v1")
