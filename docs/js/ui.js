// Rendering helpers. All text goes in via textContent; we never put
// user input or AI output into innerHTML.

export const TYPE_LABELS = {
  json: "JSON Analyzer",
  http_status: "HTTP Status Assistant",
  api_response: "API Response Analyzer",
};

const SEVERITIES = new Set(["info", "low", "medium", "high"]);
export function el(tag, opts = {}, children = []) {
  const node = document.createElement(tag);
  if (opts.class) node.className = opts.class;
  if (opts.text !== undefined && opts.text !== null) node.textContent = String(opts.text);
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      if (v === false || v === null || v === undefined) continue;
      node.setAttribute(k, v === true ? "" : String(v));
    }
  }
  if (opts.on) {
    for (const [evt, fn] of Object.entries(opts.on)) node.addEventListener(evt, fn);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

/* ---------------- toasts ---------------- */

export function toast(message, kind = "info", ms = 4000) {
  const box = document.getElementById("toasts");
  if (!box) return;
  const t = el("div", { class: `toast toast-${kind}`, text: message, attrs: { role: kind === "error" ? "alert" : "status" } });
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

/* ---------------- buttons ---------------- */

export function setBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    button.dataset.label ??= button.textContent;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    if (busyText) button.textContent = busyText;
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (button.dataset.label) button.textContent = button.dataset.label;
    delete button.dataset.label;
  }
}

export function confirmClick(button, confirmText = "Click again to confirm") {
  if (button.dataset.confirming === "1") {
    clearTimeout(Number(button.dataset.confirmTimer));
    button.classList.remove("confirming");
    button.textContent = button.dataset.originalLabel;
    delete button.dataset.confirming;
    return true;
  }
  button.dataset.originalLabel = button.textContent;
  button.dataset.confirming = "1";
  button.classList.add("confirming");
  button.textContent = confirmText;
  const timer = setTimeout(() => {
    button.classList.remove("confirming");
    button.textContent = button.dataset.originalLabel;
    delete button.dataset.confirming;
  }, 3500);
  button.dataset.confirmTimer = String(timer);
  return false;
}

export async function copyText(text, button) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      // Fallback for non-secure contexts
      const ta = el("textarea", { attrs: { readonly: true } });
      ta.value = text;
      ta.className = "visually-offscreen";
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    if (button) {
      const original = button.textContent;
      button.textContent = "Copied";
      button.classList.add("copied");
      setTimeout(() => {
        button.textContent = original;
        button.classList.remove("copied");
      }, 1500);
    }
  } catch {
    toast("Could not copy to clipboard.", "error");
  }
}

/* ---------------- backend status ---------------- */

export function setBackendStatus(state, text) {
  const node = document.getElementById("backend-status");
  if (!node) return;
  node.dataset.state = state;
  node.querySelector(".status-text").textContent = text;
}

/* ---------------- errors ---------------- */

export function describeError(err) {
  const status = err?.status;
  const msg = err?.message || "Something went wrong.";
  switch (status) {
    case 0:
      return { title: err.code === "ABORTED" ? "Cancelled" : err.code === "TIMEOUT" ? "Request timed out" : "Cannot reach the backend", message: msg };
    case 400: return { title: "Invalid request", message: msg };
    case 401: return { title: "Session renewed", message: msg };
    case 404: return { title: "Not found", message: msg };
    case 422: return { title: "Validation error", message: msg };
    case 429: return { title: "Rate limit reached", message: msg };
    case 502: return { title: "AI processing error", message: msg };
    case 503: return { title: "Service temporarily unavailable", message: msg };
    default:
      return { title: status >= 500 ? "Server error" : "Error", message: msg };
  }
}

/* ---------------- result area ---------------- */

function getResultBox() {
  return document.getElementById("result");
}

export function clearResult() {
  const box = getResultBox();
  box.replaceChildren();
  box.hidden = true;
}

export function showLoading(text, onCancel) {
  const box = getResultBox();
  box.hidden = false;
  box.setAttribute("aria-busy", "true");
  box.replaceChildren(
    el("div", { class: "result-loading" }, [
      el("span", { class: "spinner", attrs: { "aria-hidden": "true" } }),
      el("span", { text }),
      el("span", { class: "spacer" }),
      onCancel ? el("button", { class: "btn btn-small", text: "Cancel", attrs: { type: "button" }, on: { click: onCancel } }) : null,
    ]),
  );
}

export function showError(err) {
  const box = getResultBox();
  const { title, message } = describeError(err);
  box.hidden = false;
  box.removeAttribute("aria-busy");
  box.replaceChildren(
    el("div", { class: "result-error", attrs: { role: "alert" } }, [
      el("h3", { text: title }),
      el("p", { class: "finding-details", text: message }),
    ]),
  );
}

function asList(v) {
  return Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined && String(x).trim() !== "") : [];
}

function section(title, content) {
  return el("section", { class: "result-section" }, [el("h3", { text: title }), content]);
}

/** Plain-text version of a result, used by "Copy result". */
export function resultToText(analysis) {
  const r = analysis.result || {};
  const lines = [`${TYPE_LABELS[analysis.type] || analysis.type}${analysis.created_at ? ` (${formatDate(analysis.created_at)})` : ""}`, ""];
  if (r.summary) lines.push("Summary:", r.summary, "");
  const findings = Array.isArray(r.key_findings) ? r.key_findings : [];
  if (findings.length) {
    lines.push("Key findings:");
    findings.forEach((f) => lines.push(`- [${(f.severity || "info").toUpperCase()}] ${f.title || ""}${f.details ? `: ${f.details}` : ""}`));
    lines.push("");
  }
  const block = (title, items) => {
    if (!items.length) return;
    lines.push(`${title}:`);
    items.forEach((i) => lines.push(`- ${i}`));
    lines.push("");
  };
  block("Possible causes", asList(r.possible_causes));
  block("Recommended actions", asList(r.recommended_actions));
  block("Diagnostic commands", asList(r.diagnostic_commands));
  if (r.caveats) lines.push("Caveats:", String(r.caveats));
  return lines.join("\n").trim();
}

/**
 * Render a full analysis.
 * @param {{id, type, result, created_at, input_data?}} analysis
 */
export function renderResult(analysis) {
  const box = getResultBox();
  const r = analysis.result && typeof analysis.result === "object" ? analysis.result : {};
  box.hidden = false;
  box.removeAttribute("aria-busy");

  const copyBtn = el("button", { class: "btn btn-small", text: "Copy result", attrs: { type: "button" } });
  copyBtn.addEventListener("click", () => copyText(resultToText(analysis), copyBtn));

  const nodes = [
    el("div", { class: "result-head" }, [
      el("div", {}, [
        el("h2", { text: TYPE_LABELS[analysis.type] || "Analysis result" }),
        analysis.created_at ? el("p", { class: "meta", text: formatDate(analysis.created_at) }) : null,
      ]),
      el("div", { class: "result-actions" }, [copyBtn]),
    ]),
  ];

  if (r.summary) nodes.push(el("p", { class: "summary", text: r.summary }));

  const tags = [];
  const tag = (label, value) => el("span", { class: "tag" }, [`${label}: `, el("strong", { text: value })]);
  if (r.detected_format && r.detected_format !== "unknown") tags.push(tag("Format", r.detected_format));
  if (r.root_type && r.root_type !== "unknown") tags.push(tag("Root", r.root_type));
  if (r.status_code !== null && r.status_code !== undefined) tags.push(tag("Status", r.status_code));
  if (tags.length) nodes.push(el("div", { class: "tags" }, tags));

  const findings = Array.isArray(r.key_findings) ? r.key_findings.filter((f) => f && (f.title || f.details)) : [];
  if (findings.length) {
    nodes.push(section("Key findings", el("ul", { class: "findings" }, findings.map((f) => {
      const sev = SEVERITIES.has(f.severity) ? f.severity : "info";
      return el("li", { class: "finding" }, [
        el("div", { class: "finding-title" }, [
          el("span", { class: `badge sev-${sev}`, text: sev }),
          el("span", { text: f.title || "Finding" }),
        ]),
        f.details ? el("p", { class: "finding-details", text: f.details }) : null,
      ]);
    }))));
  }

  const causes = asList(r.possible_causes);
  if (causes.length) nodes.push(section("Possible causes", el("ul", { class: "result-list" }, causes.map((c) => el("li", { text: c })))));

  const actions = asList(r.recommended_actions);
  if (actions.length) nodes.push(section("Recommended actions", el("ol", { class: "result-list" }, actions.map((a) => el("li", { text: a })))));

  const commands = asList(r.diagnostic_commands);
  if (commands.length) {
    nodes.push(section("Diagnostic commands", el("ul", { class: "commands" }, commands.map((cmd) => {
      const btn = el("button", { class: "btn btn-small", text: "Copy", attrs: { type: "button", "aria-label": `Copy command: ${cmd}` } });
      btn.addEventListener("click", () => copyText(String(cmd), btn));
      return el("li", { class: "command" }, [el("code", { text: cmd }), btn]);
    }))));
  }

  if (r.caveats) nodes.push(el("p", { class: "caveats" }, [el("strong", { text: "Caveats: " }), String(r.caveats)]));

  if (analysis.input_data) {
    nodes.push(el("details", { class: "input-preview" }, [
      el("summary", { text: "Show analyzed input" }),
      el("pre", { text: analysis.input_data }),
    ]));
  }

  if (nodes.length === 1) nodes.push(el("p", { class: "muted", text: "The analysis returned no details." }));

  box.replaceChildren(...nodes);
}

export function scrollIntoViewIfNeeded(node) {
  const rect = node.getBoundingClientRect();
  if (rect.top < 0 || rect.top > window.innerHeight - 80) {
    node.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}
