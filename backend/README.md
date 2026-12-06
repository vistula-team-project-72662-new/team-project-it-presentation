# API Assistant Backend

A simple FastAPI backend for guest sessions, three types of AI analysis, and analysis history.

## Local Setup

Python 3.11 or newer is required.

```powershell
cd backend
py -3.11 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Fill in the real values in `.env`, then start the server:

```powershell
uvicorn app.main:app --reload
```

Swagger UI is available at `http://127.0.0.1:8000/docs`; the health check is at `http://127.0.0.1:8000/api/v1/health`.

Local CORS allows `localhost`, `127.0.0.1`, and `[::1]` on any port. Do not open the frontend as `file://`; serve it through a local HTTP server such as Vite or Live Server.

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret server-side key for Supabase |
| `GEMINI_API_KEY` | Google Gemini API key |
| `GEMINI_MODEL` | Gemini model; defaults to `gemini-3.8-flash` |
| `SESSION_SECRET` | Secret used to sign guest tokens; changing it invalidates existing tokens |
| `CORS_ORIGINS` | Comma-separated allowed origins; GitHub Pages (`*.github.io`) and localhost are allowed by default |
| `RATE_LIMIT_PER_MINUTE` | Requests per IP per minute; defaults to 60 |
| `PORT` | Render port; Uvicorn uses `8000` if it is not set |

Do not put keys in source code. Set them in Render's Environment settings for deployment. Never commit `.env`.

## Supabase

Run `migrations/001_initial_schema.sql` in the SQL Editor. The migration grants table access only to the `service_role` role and enables RLS without public policies. Never use the backend key in the frontend.

## API

All endpoints are under `/api/v1`. `GET /health` and `POST /sessions` are public. The other endpoints require `Authorization: Bearer <token>`.

- `POST /sessions` creates a session that expires after 30 days and returns its token.
- `GET /session` and `DELETE /session` retrieve and delete the session and its history.
- `POST /analyses` accepts `json`, `http_status`, or `api_response` as specified by the API contract.
- `GET /analyses?limit=20&offset=0` retrieves the current session's history.
- `GET /analyses/{id}`, `DELETE /analyses/{id}`, and `DELETE /history` manage analysis history.

Input is limited to 20,000 characters. Common passwords, API keys, Bearer tokens, and cookies are masked before the input is sent to Gemini and saved. The server does not call APIs described in user input or execute diagnostic commands. Rate limits are stored in process memory, so they reset on Render Free restarts and are tracked separately by each process.

Unhandled Python errors log their exception type and stack frames to Uvicorn's error log. Exception text and request contents are not logged.

## Render Free Web Service

Create a Web Service from the repository and set:

- Root Directory: `backend`
- Build Command: `pip install -r requirements.txt`
- Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`

Add all variables from the table to Render, except `PORT` (Render sets it automatically), and apply the SQL migration to Supabase.

## Tests

From the `backend` directory, run:

```powershell
pytest
```
