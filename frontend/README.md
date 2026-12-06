# API Assistant: Frontend

Static frontend for **API Assistant**, an AI-powered analyzer for JSON, HTTP status codes and API responses.
Built with plain **HTML5, CSS3 and vanilla JavaScript (ES modules)**. It uses no frameworks, no npm and no build step.

## Features

- **JSON Analyzer**: paste JSON, format it locally, validate it (with line/column errors) and analyze it.
- **HTTP Status Assistant**: status code 100–599 (quick-pick chips for common codes) plus optional context.
- **API Response Analyzer**: optional status code and Content-Type, plus a JSON or text response body.
- **Structured results**: Summary, Key findings (severity badges info/low/medium/high), Possible causes,
  Recommended actions, Diagnostic commands (each with Copy) and Caveats. Empty sections are hidden. "Copy result" copies everything as plain text.
- **Guest sessions**: no login. The token is stored in `localStorage` under `api_assistant_guest_token` and sent as
  `Authorization: Bearer <token>`. On HTTP 401 the app starts a new session and tells the user. It does **not** resend the AI request automatically.
- **History** is loaded from the backend (never stored in localStorage). It shows the newest first, and you can open, delete, clear all, or use "Load more" (20 per page).
- **Delete my data** deletes the session and all analyses on the backend, then starts a fresh session.
- Backend health indicator, loading state with **Cancel** (AbortController), 60 s request timeout, and clear messages
  for 400 / 401 / 404 / 422 / 429 / 500 / 502 / 503 and network errors.
- Responsive (desktop, tablet, mobile), keyboard-accessible tabs (arrow keys), visible focus states, Ctrl/Cmd+Enter to submit.
- **Mock API mode** for development without the backend.

## Project structure

```
frontend/
├── index.html        # page structure
├── styles.css        # minimal light theme (CSS variables)
├── config.js         # API_BASE_URL, USE_MOCK_API and limits (public values only)
├── js/
│   ├── app.js        # entry point: wires everything together
│   ├── api.js        # the only module that calls the backend (fetch, headers, errors)
│   ├── mockApi.js    # Mock API: same contract, fake data (development only)
│   ├── session.js    # guest session: create, restore, renew on 401, delete
│   ├── history.js    # history list, pagination, open/delete/clear
│   ├── analyzer.js   # tabs, forms, validation, JSON formatting, submit/cancel
│   └── ui.js         # safe DOM rendering, result view, toasts, copy
└── README.md
```

## Run locally

ES modules do not work from `file://`, so serve the folder over HTTP:

```bash
cd frontend
python -m http.server 5500
```

Then open http://localhost:5500.

## Mock API mode (no backend needed)

In `config.js`:

```js
export const USE_MOCK_API = true;
```

The mock simulates sessions, the three analyzers, history, pagination and deletes. Its data lives in `sessionStorage`,
so it is gone when you close the tab. The mock "AI" results come from simple local rules, not from Gemini.

To test error handling, include `mock:<status>` anywhere in your input:

| Input contains | Simulates |
|---|---|
| `mock:429` | rate limit |
| `mock:502` | AI returned an invalid response |
| `mock:503` | service unavailable |
| `mock:500` | server error |
| `mock:400` | bad request |
| `mock:401` | expired session (a new session is created, history resets) |

## Connecting to the real backend

1. In `config.js`:
   ```js
   export const API_BASE_URL = "https://YOUR-BACKEND.onrender.com/api/v1"; // or http://127.0.0.1:8000/api/v1
   export const USE_MOCK_API = false;
   ```
2. In `index.html`, update the Content-Security-Policy `connect-src` so it includes your backend host
   (replace `https://YOUR-BACKEND.onrender.com`). If you skip this, the browser blocks the requests.
3. Ask the backend developer to add your frontend origin to `ALLOWED_ORIGINS` (CORS):
   - local: `http://localhost:5500`
   - GitHub Pages: `https://<username>.github.io` (the origin has **no** `/repo-name/` path)

Note: Render's free tier sleeps when idle, so the first request after a break can take up to a minute.

## Deploy to GitHub Pages

1. Set `USE_MOCK_API = false` and the real HTTPS `API_BASE_URL`, and update the CSP (see above).
2. Push the repository to GitHub.
3. Go to **Settings → Pages → Build and deployment**:
   - Source: **Deploy from a branch**
   - Branch: `main`, folder: `/ (root)` if the frontend files are at the repo root.
     If they are in `frontend/`, either move them to `/docs` and choose `/docs`, or use a GitHub Actions
     "static HTML" workflow that uploads the `frontend/` folder.
4. The site will be at `https://<username>.github.io/<repo-name>/`. All paths are relative, so this works from a subfolder.

## API contract used

All under `/api/v1`. `GET /health` and `POST /sessions` are public; everything else needs the Bearer token.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /health | backend status → `{ "status": "ok" }` |
| POST | /sessions | create guest session → `{ "token", "expires_at" }` |
| GET | /session | check current session |
| DELETE | /session | delete session and all its analyses |
| POST | /analyses | `{ "type": "json" \| "http_status" \| "api_response", "payload": {...} }` → `{ id, type, result, created_at }` |
| GET | /analyses?limit=20&offset=0 | `{ items: [{ id, type, input_preview, summary, created_at }], limit, offset, has_more }` |
| GET | /analyses/{id} | `{ id, type, input_data, result, created_at }` |
| DELETE | /analyses/{id} | delete one analysis |
| DELETE | /history | delete all analyses, keep the session |

Payloads:

```json
{ "type": "json",         "payload": { "content": "{\"name\":\"John\"}" } }
{ "type": "http_status",  "payload": { "status_code": 429, "context": "optional" } }
{ "type": "api_response", "payload": { "status_code": 500, "content_type": "application/json", "body": "..." } }
```

Errors: `{ "error": { "code": "INVALID_SESSION", "message": "..." } }`. FastAPI's default `{ "detail": [...] }`
validation format is also understood.

## Security notes

- No secrets in the frontend: no Gemini key, no Supabase keys, and no direct Supabase connection.
- User input and AI output are rendered with `textContent` only (no `innerHTML`, no `eval`).
- A strict Content-Security-Policy allows only this site's own scripts and styles, plus the backend in `connect-src`.
- Requests use `credentials: "omit"` (Bearer token, no cookies).
- The UI warns users not to submit passwords, API keys or confidential data.

## Manual test checklist

- [ ] First visit creates a session (token appears in localStorage)
- [ ] Reload keeps the session and history
- [ ] Health indicator shows Online / Offline / Mock
- [ ] Valid JSON is analyzed, and invalid JSON shows a line/column error
- [ ] Status code outside 100–599 is rejected before sending
- [ ] API response analysis works with and without status/Content-Type
- [ ] Results show all non-empty sections, and copy buttons work
- [ ] History: open, delete, clear all, load more
- [ ] Delete my data gives an empty history and a new token
- [ ] 401 creates a new session with a warning, and the analysis is not resent
- [ ] 429 / 502 / 503 / backend offline show clear messages
- [ ] Works on a phone-sized screen
