
import * as api from "./api.js";
import { MAX_INPUT_CHARS } from "../config.js";
import { withSession } from "./session.js";
import { addToHistory } from "./history.js";
import {
  setBusy, showLoading, showError, renderResult, clearResult, toast, scrollIntoViewIfNeeded,
} from "./ui.js";

const MODES = ["json", "http_status", "api_response"];
const LOADING_TEXT = {
  json: "Analyzing JSON…",
  http_status: "Analyzing status code…",
  api_response: "Analyzing response…",
};

let currentMode = "json";
let pending = null; // { controller, button }

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("en-US");

export function initAnalyzer() {
  initTabs();
  initCounters();

  $("form-json").addEventListener("submit", (e) => {
    e.preventDefault();
    submitJson();
  });
  $("form-http_status").addEventListener("submit", (e) => {
    e.preventDefault();
    submitStatus();
  });
  $("form-api_response").addEventListener("submit", (e) => {
    e.preventDefault();
    submitResponse();
  });

  document.querySelectorAll('[data-action="format"]').forEach((btn) => {
    btn.addEventListener("click", () => formatJsonField(btn.dataset.target));
  });
  document.querySelectorAll('[data-action="clear"]').forEach((btn) => {
    btn.addEventListener("click", () => clearForm(btn.closest("form")));
  });
  document.querySelectorAll(".chip[data-code]").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("status-code").value = chip.dataset.code;
      setFieldError("status-code", "status-error", null);
      $("status-code").focus();
    });
  });

  [["json-input", "json-error"], ["status-code", "status-error"], ["response-body", "response-error"],
   ["response-status", "response-status-error"]].forEach(([input, error]) => {
    $(input).addEventListener("input", () => setFieldError(input, error, null));
  });

  document.querySelectorAll("form textarea").forEach((ta) => {
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        ta.form.requestSubmit();
      }
    });
  });
}

function initTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => selectMode(tab.dataset.mode));
    tab.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
      if (e.key === "Home") next = tabs[0];
      if (e.key === "End") next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        selectMode(next.dataset.mode);
        next.focus();
      }
    });
  });

  let saved = null;
  try { saved = sessionStorage.getItem("api_assistant_mode"); } catch { /* ignore */ }
  if (MODES.includes(saved)) selectMode(saved);
}

export function selectMode(mode) {
  if (!MODES.includes(mode)) return;
  currentMode = mode;
  MODES.forEach((m) => {
    const tab = $(`tab-${m}`);
    const panel = $(`panel-${m}`);
    const active = m === mode;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    panel.hidden = !active;
  });
  try { sessionStorage.setItem("api_assistant_mode", mode); } catch { /* ignore */ }
}

function initCounters() {
  document.querySelectorAll("[data-counter-for]").forEach((counter) => {
    const field = $(counter.dataset.counterFor);
    const update = () => {
      const n = field.value.length;
      counter.textContent = `${nf.format(n)} / ${nf.format(MAX_INPUT_CHARS)}`;
      counter.classList.toggle("over", n > MAX_INPUT_CHARS);
    };
    field.addEventListener("input", update);
    field._updateCounter = update;
    update();
  });
}

function refreshCounters(form) {
  form.querySelectorAll("textarea").forEach((ta) => ta._updateCounter?.());
}

function setFieldError(inputId, errorId, message) {
  const input = $(inputId);
  const error = $(errorId);
  if (message) {
    error.textContent = message;
    error.hidden = false;
    input.setAttribute("aria-invalid", "true");
  } else {
    error.textContent = "";
    error.hidden = true;
    input.removeAttribute("aria-invalid");
  }
}

export function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    let where = "";
    const pos = /position (\d+)/i.exec(err.message);
    const lc = /line (\d+) column (\d+)/i.exec(err.message);
    if (lc) {
      where = ` at line ${lc[1]}, column ${lc[2]}`;
    } else if (pos) {
      const p = Number(pos[1]);
      const before = text.slice(0, p);
      where = ` at line ${before.split("\n").length}, column ${p - before.lastIndexOf("\n")}`;
    }
    const reason = err.message.replace(/^JSON\.parse:\s*/i, "").split(" in JSON")[0];
    return { ok: false, message: `Invalid JSON${where}: ${reason}` };
  }
}

function parseStatusCode(raw, { required }) {
  const value = String(raw).trim();
  if (!value) return required ? { ok: false, message: "Enter an HTTP status code." } : { ok: true, value: null };
  if (!/^\d+$/.test(value)) return { ok: false, message: "The status code must be a whole number." };
  const n = Number(value);
  if (n < 100 || n > 599) return { ok: false, message: "The status code must be between 100 and 599." };
  return { ok: true, value: n };
}

function tooLong(text) {
  return text.length > MAX_INPUT_CHARS
    ? `The input is ${nf.format(text.length)} characters long. The limit is ${nf.format(MAX_INPUT_CHARS)}.`
    : null;
}


function formatJsonField(targetId) {
  const field = $(targetId);
  const errorId = targetId === "json-input" ? "json-error" : "response-error";
  const text = field.value.trim();
  if (!text) {
    setFieldError(targetId, errorId, "There is nothing to format yet.");
    return;
  }
  const parsed = parseJson(text);
  if (!parsed.ok) {
    setFieldError(targetId, errorId, parsed.message);
    return;
  }
  field.value = JSON.stringify(parsed.value, null, 2);
  field._updateCounter?.();
  setFieldError(targetId, errorId, null);
}

function clearForm(form) {
  if (pending) cancelPending();
  form.reset();
  form.querySelectorAll(".field-error").forEach((e) => { e.hidden = true; e.textContent = ""; });
  form.querySelectorAll("[aria-invalid]").forEach((i) => i.removeAttribute("aria-invalid"));
  refreshCounters(form);
  clearResult();
  form.querySelector("textarea, input")?.focus();
}

function cancelPending() {
  pending?.controller.abort();
}


function submitJson() {
  const text = $("json-input").value;
  if (!text.trim()) return setFieldError("json-input", "json-error", "Paste some JSON to analyze.");
  const tooBig = tooLong(text);
  if (tooBig) return setFieldError("json-input", "json-error", tooBig);
  const parsed = parseJson(text);
  if (!parsed.ok) return setFieldError("json-input", "json-error", parsed.message);

  return runAnalysis("json", { content: text }, $("form-json"), text);
}

function submitStatus() {
  const code = parseStatusCode($("status-code").value, { required: true });
  if (!code.ok) return setFieldError("status-code", "status-error", code.message);
  const context = $("status-context").value.trim();
  const tooBig = tooLong(context);
  if (tooBig) return setFieldError("status-code", "status-error", `Additional context: ${tooBig}`);

  const payload = { status_code: code.value };
  if (context) payload.context = context;
  return runAnalysis("http_status", payload, $("form-http_status"), context ? `HTTP ${code.value}: ${context}` : `HTTP ${code.value}`);
}

function submitResponse() {
  const code = parseStatusCode($("response-status").value, { required: false });
  if (!code.ok) return setFieldError("response-status", "response-status-error", code.message);
  const body = $("response-body").value;
  if (!body.trim()) return setFieldError("response-body", "response-error", "Paste the response body to analyze.");
  const tooBig = tooLong(body);
  if (tooBig) return setFieldError("response-body", "response-error", tooBig);

  const contentType = $("response-content-type").value.trim();
  const payload = {
    status_code: code.value,
    content_type: contentType || null,
    body,
  };
  return runAnalysis("api_response", payload, $("form-api_response"), body);
}

async function runAnalysis(type, payload, form, previewSource) {
  if (pending) return; // one analysis at a time
  const button = form.querySelector('button[type="submit"]');
  const controller = new AbortController();
  pending = { controller, button };

  setBusy(button, true, "Analyzing…");
  showLoading(LOADING_TEXT[type], cancelPending);
  scrollIntoViewIfNeeded(document.getElementById("result"));

  try {
    const analysis = await withSession(
      () => api.createAnalysis(type, payload, { signal: controller.signal }),
      { retry: false },
    );
    renderResult(analysis);
    addToHistory(analysis, previewSource.replace(/\s+/g, " ").slice(0, 120));
  } catch (err) {
    if (err.code === "ABORTED") {
      clearResult();
      toast("Analysis cancelled.", "info");
    } else {
      showError(err);
    }
  } finally {
    setBusy(button, false);
    pending = null;
  }
}

export function getCurrentMode() {
  return currentMode;
}
