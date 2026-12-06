
import * as api from "./api.js";
import { HISTORY_PAGE_SIZE } from "../config.js";
import { withSession, onSessionChange } from "./session.js";
import {
  el, formatDate, TYPE_LABELS, toast, describeError, confirmClick,
  renderResult, showLoading, showError, scrollIntoViewIfNeeded,
} from "./ui.js";

const state = {
  items: [],
  offset: 0,
  hasMore: false,
  loading: false,
  activeId: null,
};

let dom = {};

export function initHistory() {
  dom = {
    list: document.getElementById("history-list"),
    empty: document.getElementById("history-empty"),
    error: document.getElementById("history-error"),
    more: document.getElementById("history-more"),
    clear: document.getElementById("history-clear"),
  };

  dom.more.addEventListener("click", () => loadHistory({ reset: false }));
  dom.clear.addEventListener("click", onClearAll);

  onSessionChange(() => {
    state.items = [];
    state.offset = 0;
    state.hasMore = false;
    state.activeId = null;
    render();
  });
}

export async function loadHistory({ reset = true } = {}) {
  if (state.loading) return;
  state.loading = true;
  dom.more.disabled = true;
  dom.error.hidden = true;

  const offset = reset ? 0 : state.offset;
  try {
    const data = await withSession(() => api.getHistory(HISTORY_PAGE_SIZE, offset), { retry: true });
    const items = Array.isArray(data?.items) ? data.items : [];
    state.items = reset ? items : dedupe([...state.items, ...items]);
    state.offset = offset + items.length;
    state.hasMore = Boolean(data?.has_more);
  } catch (err) {
    const { title, message } = describeError(err);
    dom.error.textContent = `${title}: ${message}`;
    dom.error.hidden = false;
  } finally {
    state.loading = false;
    dom.more.disabled = false;
    render();
  }
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
}

export function addToHistory(analysis, inputPreview) {
  state.items = dedupe([
    {
      id: analysis.id,
      type: analysis.type,
      input_preview: inputPreview,
      summary: analysis.result?.summary || "",
      created_at: analysis.created_at,
    },
    ...state.items,
  ]);
  state.offset += 1;
  state.activeId = analysis.id;
  render();
}

export function setActive(id) {
  state.activeId = id;
  render();
}

function render() {
  const { list, empty, more, clear } = dom;
  list.replaceChildren(...state.items.map(renderItem));
  empty.hidden = state.items.length > 0 || !dom.error.hidden;
  more.hidden = !state.hasMore;
  clear.hidden = state.items.length === 0;
}

function renderItem(item) {
  const openBtn = el("button", {
    class: "btn btn-small",
    text: "Open",
    attrs: { type: "button", "aria-label": `Open ${TYPE_LABELS[item.type] || "analysis"} from ${formatDate(item.created_at)}` },
  });
  const delBtn = el("button", {
    class: "btn btn-small btn-ghost",
    text: "Delete",
    attrs: { type: "button", "aria-label": `Delete ${TYPE_LABELS[item.type] || "analysis"} from ${formatDate(item.created_at)}` },
  });
  openBtn.addEventListener("click", () => openAnalysis(item.id, openBtn));
  delBtn.addEventListener("click", () => removeAnalysis(item.id, delBtn));

  return el("li", { class: `history-item${item.id === state.activeId ? " active" : ""}` }, [
    el("span", { class: "history-type", text: TYPE_LABELS[item.type] || item.type }),
    el("p", { class: "history-summary", text: item.summary || "Analysis" }),
    item.input_preview ? el("p", { class: "history-preview", text: item.input_preview, attrs: { title: item.input_preview } }) : null,
    el("div", { class: "history-row" }, [
      el("time", { class: "history-date", text: formatDate(item.created_at), attrs: { datetime: item.created_at } }),
      el("div", { class: "history-buttons" }, [openBtn, delBtn]),
    ]),
  ]);
}

async function openAnalysis(id, button) {
  button.disabled = true;
  showLoading("Loading analysis…");
  try {
    const analysis = await withSession(() => api.getAnalysis(id), { retry: true });
    renderResult(analysis);
    setActive(id);
    scrollIntoViewIfNeeded(document.getElementById("result"));
  } catch (err) {
    showError(err);
    if (err.status === 404) {
      state.items = state.items.filter((i) => i.id !== id);
      render();
    }
  } finally {
    button.disabled = false;
  }
}

async function removeAnalysis(id, button) {
  if (!confirmClick(button, "Confirm")) return;
  button.disabled = true;
  try {
    await withSession(() => api.deleteAnalysis(id), { retry: false });
    removeLocal(id);
    toast("Analysis deleted.", "success");
  } catch (err) {
    if (err.status === 404) {
      removeLocal(id);
    } else {
      toast(describeError(err).message, "error");
      button.disabled = false;
    }
  }
}

function removeLocal(id) {
  state.items = state.items.filter((i) => i.id !== id);
  state.offset = Math.max(0, state.offset - 1);
  if (state.activeId === id) {
    state.activeId = null;
    const box = document.getElementById("result");
    box.replaceChildren();
    box.hidden = true;
  }
  render();
}

async function onClearAll() {
  const btn = dom.clear;
  if (!confirmClick(btn, "Clear everything?")) return;
  btn.disabled = true;
  try {
    await withSession(() => api.clearHistory(), { retry: false });
    state.items = [];
    state.offset = 0;
    state.hasMore = false;
    state.activeId = null;
    render();
    toast("History cleared.", "success");
  } catch (err) {
    toast(describeError(err).message, "error");
  } finally {
    btn.disabled = false;
  }
}
