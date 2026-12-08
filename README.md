# API Assistant

API Assistant is a student project about **Supabase and Backend-as-a-Service** and **building LLM-powered applications in Python**. It is a small web application that uses AI to explain JSON data, HTTP status codes, and API responses.

## Please note!!!

Please note that free tier of **Supabase,Render hostings and Google Gemini are used**. For latest commit of **08.12.2026** the application works **well**, if you found any issues please note that they can come due to unavailability of Supabase hosting or Render hosting or Google Gemini!
Please note that **Google Gemini** may be overloaded so application may not answer to your analysis request!
Please note that **Supabase DB** will be suspended by Provider if there is no activity in application for 1 week!
Please note that **Render hosting** may also suspend our backend if there is no activity in application for 15 minutes!

## Project materials

- **Presentation:** [API Assistant — Project Presentation](https://docs.google.com/presentation/d/1Sb8Ry1RD0l1H3NaNHrXFn8t44Y5A__K2eI70AjwjIaM/edit).
- **YouTube video:** [API Assistant Full App presentation (120+ minute video)](https://www.youtube.com/watch?v=QBiC4E_jRT4&feature=youtu.be).
- **Speakers notes:** [`materials/speaker_notes.txt`](materials/speaker_notes.txt)
- **Project Web-site:** https://vistula-team-project-72662-new.github.io/team-project-it-presentation/

## Team

| Student | Student ID |
| --- | ---: |
| Danylo Chernyak | 72346 |
| Nikita Mukhametdinov | 72662 |

## Features

- Analyze JSON, HTTP status codes, and API responses.
- Show summaries, findings, possible causes, and recommended actions.
- Create guest sessions without user registration.
- Save and browse analysis history.
- Delete individual analyses, all history, or all data for a session.
- Mask common secrets in submitted data before sending it to the AI service.
- Run the frontend in mock mode without a backend.

## Technology

- **Frontend:** HTML, CSS, and vanilla JavaScript. No build step or npm packages are required.
- **Backend:** Python 3.11+, FastAPI, and Uvicorn.
- **AI:** Google Gemini API. The backend defaults to `gemini-3.8-flash`.
- **Database:** Supabase PostgreSQL.
- **Deployment:** static frontend can be hosted on GitHub Pages; backend can be hosted on Render.

## Repository structure

```text
.
├── docs/                       # Static frontend
│   ├── index.html
│   ├── config.js               # Frontend API URL and mock mode
│   ├── styles.css
│   ├── js/
│   └── README.md               # Frontend details
└── backend/
    ├── app/                    # FastAPI application
    ├── migrations/             # Supabase SQL migration
    ├── tests/
    ├── requirements.txt
    └── README.md               # Backend setup and deployment details
```

## Run locally

### 1. Start the backend

In PowerShell:

```powershell
cd backend
py -3.11 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Create `backend/.env` with your own credentials:

```env
SUPABASE_URL=https://YOUR-PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY
GEMINI_API_KEY=YOUR_GEMINI_API_KEY
SESSION_SECRET=YOUR_LONG_RANDOM_SECRET
```

Apply [`backend/migrations/001_initial_schema.sql`](backend/migrations/001_initial_schema.sql) in the Supabase SQL Editor. Then start the API:

```powershell
uvicorn app.main:app --reload
```

The API will be available at `http://127.0.0.1:8000`. Open the interactive API documentation at [`/docs`](http://127.0.0.1:8000/docs); the health endpoint is [`/api/v1/health`](http://127.0.0.1:8000/api/v1/health).

### 2. Start the frontend

In a second PowerShell window:

```powershell
cd docs
python -m http.server 5500
```

Open `http://localhost:5500`. The frontend must be served over HTTP; opening `index.html` directly with `file://` will not work correctly.

To connect the local frontend to the local backend, set these values in `docs/config.js`:

```js
export const API_BASE_URL = "http://127.0.0.1:8000/api/v1";
export const USE_MOCK_API = false;
```

To use the frontend without the backend, set `USE_MOCK_API` to `true`. The mock mode uses sample data and does not call Gemini or Supabase.

## API overview

All endpoints use the `/api/v1` prefix. `GET /health` and `POST /sessions` are public. Other endpoints require a guest token in the `Authorization` header:

```text
Authorization: Bearer <token>
```

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Check whether the API is running. |
| `POST` | `/sessions` | Create a guest session and return its token. |
| `GET` | `/session` | Get the current session. |
| `DELETE` | `/session` | Delete the session and its analyses. |
| `POST` | `/analyses` | Analyze JSON, an HTTP status, or an API response. |
| `GET` | `/analyses` | List analysis history. |
| `GET` | `/analyses/{id}` | Get one saved analysis. |
| `DELETE` | `/analyses/{id}` | Delete one saved analysis. |
| `DELETE` | `/history` | Delete all analyses for the current session. |

Example analysis request:

```json
{
  "type": "http_status",
  "payload": {
    "status_code": 503,
    "context": "The service is temporarily unavailable."
  }
}
```

Create a session in PowerShell and keep its token private:

```powershell
$session = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8000/api/v1/sessions"
$token = $session.token
```

The frontend creates and stores a guest token automatically. Do not share session tokens or add them to source code.

## Configuration and security

- Keep `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, and `SESSION_SECRET` in `backend/.env` locally and in the backend host's environment settings when deployed.
- Never put backend secrets in `docs/config.js`; frontend files are public.
- Do not commit `backend/.env` or real session tokens.
- The backend limits analysis input to 20,000 characters and masks common passwords, API keys, Bearer tokens, and cookies before saving or sending input to Gemini.
- Guest sessions expire after 30 days. The database stores a hash of the session token.

## Deployment and more details

For the full backend environment variable list, Supabase setup, Render commands, and tests, see [`backend/README.md`](backend/README.md). For frontend features, GitHub Pages deployment, mock mode, and the API contract, see [`docs/README.md`](docs/README.md).
