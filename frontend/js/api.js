
import { API_BASE_URL, USE_MOCK_API, REQUEST_TIMEOUT_MS } from "../config.js";
import { handleMockRequest } from "./mockApi.js";

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const DEFAULT_MESSAGES = {
  400: "The request was not accepted. Please check your input.",
  401: "Your guest session is invalid or has expired.",
  404: "The requested analysis was not found.",
  422: "The input did not pass validation.",
  429: "Too many requests. Please wait a moment and try again.",
  500: "The server ran into an error. Please try again later.",
  502: "The AI service returned an invalid response. Please try again.",
  503: "The service is temporarily unavailable. Please try again later.",
};

let tokenProvider = () => null;
export function setTokenProvider(fn) {
  tokenProvider = fn;
}

function toApiError(status, data) {
  // Contract format: { "error": { "code": "...", "message": "..." } }
  if (data && typeof data === "object" && data.error && typeof data.error === "object") {
    return new ApiError(
      status,
      String(data.error.code || `HTTP_${status}`),
      String(data.error.message || DEFAULT_MESSAGES[status] || `Request failed (HTTP ${status}).`),
      data.error.details ?? null,
    );
  }
  if (data && Array.isArray(data.detail)) {
    const msg = data.detail
      .map((d) => {
        const loc = Array.isArray(d.loc) ? d.loc.filter((p) => p !== "body").join(".") : "";
        return loc ? `${loc}: ${d.msg}` : d.msg;
      })
      .join("\n");
    return new ApiError(status, "VALIDATION_ERROR", msg || DEFAULT_MESSAGES[422], data.detail);
  }
  if (data && typeof data.detail === "string") {
    return new ApiError(status, `HTTP_${status}`, data.detail);
  }
  const fallback =
    DEFAULT_MESSAGES[status] ||
    (status >= 500 ? DEFAULT_MESSAGES[500] : `Request failed (HTTP ${status}).`);
  return new ApiError(status, `HTTP_${status}`, fallback);
}

async function send(method, path, { body, token, signal }) {
  if (USE_MOCK_API) {
    return handleMockRequest(method, path, { body, token, signal });
  }

  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(API_BASE_URL + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
    credentials: "omit", // Bearer token auth, no cookies
    cache: "no-store",
  });

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: res.status, data };
}

async function request(method, path, { body, auth = true, signal } = {}) {
  let token = null;
  if (auth) {
    token = tokenProvider();
    if (!token) throw new ApiError(401, "NO_SESSION", "No guest session is available.");
  }

  // Combine the caller's signal (user pressed Cancel) with our own timeout.
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onCallerAbort, { once: true });
  }

  let response;
  try {
    response = await send(method, path, { body, token, signal: controller.signal });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (timedOut) {
      throw new ApiError(0, "TIMEOUT", "The request took too long and was stopped. Please try again.");
    }
    if (signal?.aborted || err?.name === "AbortError") {
      throw new ApiError(0, "ABORTED", "The request was cancelled.");
    }
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "Cannot connect to the backend. Check your internet connection or try again later.",
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }

  const { status, data } = response;
  if (status < 200 || status >= 300) throw toApiError(status, data);
  return data;
}

export function getHealth({ signal } = {}) {
  return request("GET", "/health", { auth: false, signal });
}

export async function createSession() {
  const data = await request("POST", "/sessions", { auth: false });
  const token = data?.token;
  if (!token || typeof token !== "string") {
    throw new ApiError(502, "BAD_SESSION_RESPONSE", "The backend did not return a session token.");
  }
  return { token, expires_at: data.expires_at ?? data.session?.expires_at ?? null };
}

export function getSession() {
  return request("GET", "/session");
}

export function deleteSession() {
  return request("DELETE", "/session");
}

export function createAnalysis(type, payload, { signal } = {}) {
  return request("POST", "/analyses", { body: { type, payload }, signal });
}

export function getAnalysis(id) {
  return request("GET", `/analyses/${encodeURIComponent(id)}`);
}

export function getHistory(limit = 20, offset = 0) {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return request("GET", `/analyses?${qs}`);
}

export function deleteAnalysis(id) {
  return request("DELETE", `/analyses/${encodeURIComponent(id)}`);
}

export function clearHistory() {
  return request("DELETE", "/history");
}

export const isMockMode = USE_MOCK_API;
