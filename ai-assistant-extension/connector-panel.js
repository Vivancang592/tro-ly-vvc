const BRIDGE = "http://127.0.0.1:8787";

const $ = (id) => document.getElementById(id);

async function currentTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs && tabs[0];
}

async function checkBridge() {
  try {
    const res = await fetch(`${BRIDGE}/browser/status`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const info = await res.json();
    const on = !!info.connected;
    $("bridgeDot").classList.toggle("on", on);
    $("bridgeText").textContent = on
      ? "Bridge đã kết nối · connector đang chạy"
      : "Bridge đang chạy nhưng chưa thấy connector poll";
  } catch (_) {
    $("bridgeDot").classList.remove("on");
    $("bridgeText").textContent = "Chưa kết nối Bridge (mở app desktop)";
  }
}

async function renderTab() {
  try {
    const tab = await currentTab();
    if (!tab) throw new Error("Không có tab active.");
    $("tabInfo").innerHTML = `
      <div class="row"><strong>${escapeHtml(tab.title || "(không tiêu đề)")}</strong></div>
      <div class="hint" style="margin-top:4px">${escapeHtml(tab.url || "")}</div>`;
  } catch (err) {
    $("tabInfo").textContent = String(err.message || err);
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

$("refresh").addEventListener("click", () => {
  void checkBridge();
  void renderTab();
});

void checkBridge();
void renderTab();
setInterval(() => { void checkBridge(); }, 5000);
