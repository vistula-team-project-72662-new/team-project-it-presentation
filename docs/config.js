// Public, non-secret configuration for the API Assistant frontend.
// Never put API keys, Supabase keys or any other secret in this file.

// Base URL of the FastAPI backend (must end with /api/v1, no trailing slash).
// Local backend:  "http://127.0.0.1:8000/api/v1"
export const API_BASE_URL = "https://team-project-it-presentation.onrender.com/api/v1";

// true  -> use the built-in Mock API (no backend needed, for UI development)
// false -> talk to the real backend at API_BASE_URL (use this for the published site)
export const USE_MOCK_API = false;

// Must match the backend limit.
export const MAX_INPUT_CHARS = 20000;

// Number of history items loaded per page (backend max is 50).
export const HISTORY_PAGE_SIZE = 20;

// Client-side timeout for a single request, in milliseconds.
export const REQUEST_TIMEOUT_MS = 60000;
