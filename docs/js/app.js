
import * as api from "./api.js";
import { initSession, deleteMyData } from "./session.js";
import { initHistory, loadHistory } from "./history.js";
import { initAnalyzer } from "./analyzer.js";
import { setBackendStatus, toast, describeError, confirmClick, clearResult, setBusy } from "./ui.js";

async function checkHealth() {
  if (api.isMockMode) {
    setBackendStatus("mock", "Mock API mode");
    return true;
  }
  setBackendStatus("checking", "Checking backend…");
  try {
    const data = await api.getHealth();
    const online = data?.status === "ok";
    setBackendStatus(online ? "online" : "offline", online ? "Backend online" : "Backend degraded");
    return online;
  } catch {
    setBackendStatus("offline", "Backend offline");
    return false;
  }
}

function initHistoryToggle() {
  const btn = document.getElementById("history-toggle");
  const panel = document.getElementById("history-panel");
  const layout = document.querySelector(".layout");
  const narrow = window.matchMedia("(max-width: 960px)");

  btn.addEventListener("click", () => {
    if (narrow.matches) {
      panel.hidden = false;
      layout.classList.remove("history-hidden");
      btn.setAttribute("aria-expanded", "true");
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const show = panel.hidden;
    panel.hidden = !show;
    layout.classList.toggle("history-hidden", !show);
    btn.setAttribute("aria-expanded", String(show));
  });
}

function initDeleteMyData() {
  const btn = document.getElementById("delete-data");
  btn.addEventListener("click", async () => {
    if (!confirmClick(btn, "Click again to delete everything")) return;
    setBusy(btn, true, "Deleting…");
    try {
      await deleteMyData();
      clearResult();
      toast("Your session and all saved analyses were deleted. A new empty session was started.", "success", 6000);
    } catch (err) {
      toast(describeError(err).message, "error");
    } finally {
      setBusy(btn, false);
    }
  });
}

async function start() {
  initAnalyzer();
  initHistory();
  initHistoryToggle();
  initDeleteMyData();

  const healthy = await checkHealth();

  try {
    await initSession();
    await loadHistory();
  } catch (err) {
    const { message } = describeError(err);
    toast(`Could not start a guest session. ${message}`, "error", 8000);
    if (healthy && !api.isMockMode) setBackendStatus("offline", "Session unavailable");
  }

  if (!api.isMockMode) setInterval(checkHealth, 60000);
}

start();
