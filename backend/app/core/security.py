import hashlib
import hmac
import re
import secrets


_SECRET_KEY = r"(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|authorization|cookie|set-cookie)"
_SECRET_QUOTED = re.compile(rf'''(?i)(["']?{_SECRET_KEY}["']?\s*[:=]\s*)(["'])(.*?)(?<!\\)\2''')
_SECRET_UNQUOTED = re.compile(rf'''(?i)(["']?{_SECRET_KEY}["']?\s*[:=]\s*)(?!["'])([^,;}}\r\n]+)''')
_BEARER = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]+=*")
_KNOWN_KEY = re.compile(r"\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b")


def create_guest_token(session_secret: str) -> str:
    random_part = secrets.token_urlsafe(32)
    signature = hmac.new(session_secret.encode(), random_part.encode(), hashlib.sha256).hexdigest()
    return f"{random_part}.{signature}"


def valid_guest_token(token: str, session_secret: str) -> bool:
    try:
        random_part, signature = token.rsplit(".", 1)
    except ValueError:
        return False
    expected = hmac.new(session_secret.encode(), random_part.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, expected)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def mask_secrets(value: str) -> str:
    value = _BEARER.sub("Bearer [REDACTED]", value)
    value = _SECRET_QUOTED.sub(lambda match: f"{match.group(1)}{match.group(2)}[REDACTED]{match.group(2)}", value)
    value = _SECRET_UNQUOTED.sub(lambda match: f"{match.group(1)}[REDACTED]", value)
    return _KNOWN_KEY.sub("[REDACTED]", value)
