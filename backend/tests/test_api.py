from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient

from app.database.client import get_supabase
from app.main import app
from app.schemas.analysis import AnalysisResult
from app.services.ai import get_analyzer
from app.core.security import mask_secrets

_fake_database = None


class FakeQuery:
    def __init__(self, database, table):
        self.database = database
        self.table_name = table
        self.operation = "select"
        self.values = None
        self.filters = {}
        self.start = None
        self.end = None
        self.sort_descending = False

    def select(self, *_args):
        return self

    def insert(self, values):
        self.operation = "insert"
        self.values = values
        return self

    def delete(self):
        self.operation = "delete"
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def limit(self, _limit):
        return self

    def order(self, _key, desc=False):
        self.sort_descending = desc
        return self

    def range(self, start, end):
        self.start, self.end = start, end
        return self

    def execute(self):
        rows = self.database.rows[self.table_name]
        if self.operation == "insert":
            row = dict(self.values)
            row["id"] = str(uuid4())
            row["created_at"] = datetime.now(timezone.utc).isoformat()
            rows.append(row)
            return SimpleNamespace(data=[row])

        selected = [row for row in rows if all(row.get(key) == value for key, value in self.filters.items())]
        if self.operation == "delete":
            self.database.rows[self.table_name] = [row for row in rows if row not in selected]
            if self.table_name == "guest_sessions":
                deleted_ids = {row["id"] for row in selected}
                self.database.rows["api_analyses"] = [
                    row for row in self.database.rows["api_analyses"] if row["session_id"] not in deleted_ids
                ]
            return SimpleNamespace(data=selected)

        if self.sort_descending:
            selected.sort(key=lambda row: row["created_at"], reverse=True)
        if self.start is not None:
            selected = selected[self.start : self.end + 1]
        return SimpleNamespace(data=selected)


class FakeDatabase:
    def __init__(self):
        self.rows = {"guest_sessions": [], "api_analyses": []}

    def table(self, name):
        return FakeQuery(self, name)


class FakeAnalyzer:
    def analyze(self, _analysis_type, _input_data):
        return AnalysisResult(summary="Looks good", detected_format="json", root_type="object")


def setup_function():
    global _fake_database
    import os

    os.environ["SESSION_SECRET"] = "test-secret-with-more-than-32-characters"
    from app.core.config import get_settings

    get_settings.cache_clear()
    _fake_database = FakeDatabase()
    app.dependency_overrides[get_supabase] = lambda: _fake_database
    app.dependency_overrides[get_analyzer] = FakeAnalyzer


def teardown_function():
    app.dependency_overrides.clear()


def test_health_is_public():
    response = TestClient(app).get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_cors_accepts_local_dev_server_ports():
    response = TestClient(app).options(
        "/api/v1/sessions",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_secret_masking_covers_spaced_passwords_and_bearer_tokens():
    masked = mask_secrets('{"password":"my secret phrase","authorization":"Bearer abc.def"}')
    assert "my secret phrase" not in masked
    assert "abc.def" not in masked


def test_session_token_is_required_for_protected_routes():
    response = TestClient(app).get("/api/v1/session")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "INVALID_SESSION"


def test_create_session_and_masked_analysis():
    client = TestClient(app)
    session = client.post("/api/v1/sessions").json()
    headers = {"Authorization": f"Bearer {session['token']}"}
    created = client.post(
        "/api/v1/analyses",
        headers=headers,
        json={"type": "json", "payload": {"content": '{"password":"secret123","name":"Ada"}'}},
    )
    assert created.status_code == 200
    assert created.json()["result"]["summary"] == "Looks good"

    history = client.get("/api/v1/analyses", headers=headers).json()
    assert len(history["items"]) == 1
    assert "secret123" not in history["items"][0]["input_preview"]

    session_row = _fake_database.rows["guest_sessions"][0]
    assert session_row["token_hash"] != session["token"]


def test_api_response_secrets_are_masked_before_saving():
    client = TestClient(app)
    session = client.post("/api/v1/sessions").json()
    headers = {"Authorization": f"Bearer {session['token']}"}
    body = '{"password":"phrase with spaces","authorization":"Bearer hidden.token"}'
    response = client.post(
        "/api/v1/analyses",
        headers=headers,
        json={
            "type": "api_response",
            "payload": {"status_code": 500, "content_type": "application/json", "body": body},
        },
    )
    assert response.status_code == 200
    stored_input = _fake_database.rows["api_analyses"][0]["input_data"]
    assert "phrase with spaces" not in stored_input
    assert "hidden.token" not in stored_input


def test_delete_analysis_removes_only_the_current_sessions_record():
    client = TestClient(app)
    session = client.post("/api/v1/sessions").json()
    headers = {"Authorization": f"Bearer {session['token']}"}
    created = client.post(
        "/api/v1/analyses",
        headers=headers,
        json={"type": "json", "payload": {"content": "{}"}},
    ).json()

    deleted = client.delete(f"/api/v1/analyses/{created['id']}", headers=headers)
    assert deleted.status_code == 200
    assert client.get(f"/api/v1/analyses/{created['id']}", headers=headers).status_code == 404
    assert client.get("/api/v1/analyses", headers=headers).json()["items"] == []


def test_input_size_is_checked_before_secret_masking():
    client = TestClient(app)
    session = client.post("/api/v1/sessions").json()
    response = client.post(
        "/api/v1/analyses",
        headers={"Authorization": f"Bearer {session['token']}"},
        json={"type": "json", "payload": {"content": "x" * 20_001}},
    )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "INPUT_TOO_LARGE"


def test_analysis_cannot_be_read_by_another_session():
    client = TestClient(app)
    first = client.post("/api/v1/sessions").json()
    first_headers = {"Authorization": f"Bearer {first['token']}"}
    created = client.post(
        "/api/v1/analyses",
        headers=first_headers,
        json={"type": "json", "payload": {"content": "{}"}},
    ).json()

    second = client.post("/api/v1/sessions").json()
    second_headers = {"Authorization": f"Bearer {second['token']}"}
    response = client.get(f"/api/v1/analyses/{created['id']}", headers=second_headers)
    assert response.status_code == 404
