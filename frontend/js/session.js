
import * as api from "./api.js";
import { ApiError } from "./api.js";
import { toast } from "./ui.js";

const TOKEN_KEY = "api_assistant_guest_token";
let memoryToken = null;
let renewing = null;
const listeners = new Set();

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || memoryToken;
  } catch {
    return memoryToken;
  }
}

function setToken(token) {
  memoryToken = token;
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch { /* private mode etc: keep in memory */ }
}

function clearToken() {
  memoryToken = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

export function onSessionChange(fn) {
  listeners.add(fn);
}

function notify() {
  listeners.forEach((fn) => fn());
}

export function isAuthError(err) {
  return err instanceof ApiError && err.status === 401;
}

async function startNewSession() {
  const { token } = await api.createSession();
  setToken(token);
  notify();
}

export async function initSession() {
  api.setTokenProvider(getToken);
  if (!getToken()) {
    await startNewSession();
    return { restored: false };
  }
  try {
    await api.getSession();
    return { restored: true };
  } catch (err) {
    if (!isAuthError(err)) throw err;
    await renewAfterAuthError();
    return { restored: false };
  }
}

export function renewAfterAuthError() {
  if (!renewing) {
    renewing = (async () => {
      clearToken();
      await startNewSession();
      toast("Your previous guest session expired, so its history is no longer available. A new session was started.", "warning", 7000);
    })().finally(() => {
      renewing = null;
    });
  }
  return renewing;
}

export async function withSession(fn, { retry = false } = {}) {
  try {
    return await fn();
  } catch (err) {
    if (!isAuthError(err)) throw err;
    await renewAfterAuthError();
    if (retry) return fn();
    throw new ApiError(401, "SESSION_RENEWED", "Your session was renewed. Please submit your analysis again.");
  }
}

export async function deleteMyData() {
  try {
    await api.deleteSession();
  } catch (err) {
    if (!isAuthError(err)) throw err;
  }
  clearToken();
  await startNewSession();
}
