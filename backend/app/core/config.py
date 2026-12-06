from dataclasses import dataclass
from functools import lru_cache
import os

from dotenv import load_dotenv


load_dotenv()


@dataclass(frozen=True)
class Settings:
    supabase_url: str
    supabase_service_role_key: str
    gemini_api_key: str
    gemini_model: str
    session_secret: str
    cors_origins: tuple[str, ...]
    rate_limit: int


@lru_cache
def get_settings() -> Settings:
    origins = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:5500,http://localhost:5500",
    )
    return Settings(
        supabase_url=os.getenv("SUPABASE_URL", ""),
        supabase_service_role_key=os.getenv("SUPABASE_SERVICE_ROLE_KEY", ""),
        gemini_api_key=os.getenv("GEMINI_API_KEY", ""),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-3.8-flash"),
        session_secret=os.getenv("SESSION_SECRET", ""),
        cors_origins=tuple(origin.strip() for origin in origins.split(",") if origin.strip()),
        rate_limit=int(os.getenv("RATE_LIMIT_PER_MINUTE", "60")),
    )
