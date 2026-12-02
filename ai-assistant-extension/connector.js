// Browser connector: nhận lệnh từ Bridge (desktop app), thao tác trên TAB ĐANG ACTIVE.
// Không đọc/ghi tab khác. Đã cài extension là được phép thao tác tab đang active.
(() => {
  const BRIDGE = "http://127.0.0.1:8787";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s, n = 300) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);

  if (globalThis.__vvcConnectorStarted) return;
  globalThis.__vvcConnectorStarted = true;

  async function activeTab() {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || tab.id == null) throw new Error("Không tìm thấy tab đang active.");
    if (!/^https?:/i.test(tab.url || "")) throw new Error("Chỉ hỗ trợ tab http/https; hãy mở một trang web.");
    return tab;
  }

  function tabInfo(tab) {
    return { id: tab.id, url: tab.url || "", title: tab.title || "", active: true };
  }

  async function ensureScripts(tabId) {
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { type: "vvc:ping" }, { frameId: 0 });
      if (pong && pong.ok) return;
    } catch (_) { /* chưa chèn */ }
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ["snapshot.js", "overlay.js", "actions.js"],
    });
    await sleep(120);
  }

  async function pageMessage(tabId, message) {
    await ensureScripts(tabId);
    return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  }

  async function confirmInPage(tabId, text) {
    // Hộp xác nhận thật của trình duyệt, chạy trong main world của tab đang active.
    try {
      const out = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        world: "MAIN",
        func: (message) => Promise.resolve(window.confirm(String(message))),
        args: [String(text || "Bạn có chắc muốn tiếp tục?")],
      });
      return !!(out && out[0] && out[0].result);
    } catch (_) {
      return false;
    }
  }

  async function waitComplete(tabId, timeout = 15000) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        try { chrome.tabs.onUpdated.removeListener(listener); } catch (_) {}
        resolve(ok);
      };
      const listener = (id, info) => { if (id === tabId && info.status === "complete") finish(true); };
      chrome.tabs.onUpdated.addListener(listener);
      setTimeout(() => finish(false), timeout);
    });
  }

  async function run(cmd) {
    const tab = await activeTab();
    const command = String(cmd.command || "");
    const args = cmd.args && typeof cmd.args === "object" ? cmd.args : {};

    if (command === "browser_status") {
      return {
        ok: true,
        message: `Extension đã kết nối Bridge.\nTab đang active: ${tab.title || ""} — ${tab.url || ""}`,
        data: {
          tab: tabInfo(tab),
          version: chrome.runtime.getManifest().version,
          bridge: BRIDGE,
        },
      };
    }

    if (command === "browser_navigate") {
      const url = String(args.url || "").trim();
      if (!/^https?:\/\//i.test(url)) throw new Error("URL phải bắt đầu bằng http:// hoặc https://.");
      await chrome.tabs.update(tab.id, { url });
      await waitComplete(tab.id);
      const after = await activeTab();
      return {
        ok: true,
        message: `Đã mở ${url}\nTab hiện tại: ${after.title || ""} — ${after.url || url}`,
        data: { url: after.url || url, title: after.title || "", tab: tabInfo(after) },
      };
    }


    if (command === "browser_snapshot") {
      const res = await pageMessage(tab.id, {
        type: "vvc:snapshot",
        opts: {
          maxElements: Math.max(20, Math.min(200, Number(args.max_elements || 120))),
          includeText: args.include_text !== false,
        },
      });
      if (!res || !res.ok) return { ok: false, message: (res && res.message) || "Không đọc được trang." };
      return {
        ok: true,
        message: res.text || "Đã chụp trang.",
        data: { text: res.text || "", snapshot: res.snapshot || null, tab: tabInfo(tab) },
      };
    }

    if (command === "browser_act") {
      const action = args.action && typeof args.action === "object" ? args.action : {};
      if (!action.type) return { ok: false, message: "Thiếu action.type." };
      const assess = await pageMessage(tab.id, { type: "vvc:assess", action });
      if (assess && assess.ok && assess.risky) {
        const yes = await confirmInPage(tab.id, `Xác nhận thao tác có thể khó hoàn tác:\n${assess.reason || "Bạn có chắc muốn tiếp tục?"}`);
        if (!yes) return { ok: false, message: "Người dùng đã hủy thao tác nguy hiểm." };
      }
      const started = Date.now();
      const res = await pageMessage(tab.id, { type: "vvc:act", action });
      if (!res || !res.ok) return { ok: false, message: (res && res.message) || "Thao tác thất bại." };
      const after = await activeTab();
      const url = res.url || after.url || tab.url || "";
      const title = res.title || after.title || tab.title || "";
      return {
        ok: true,
        message: `${res.message || "Đã thao tác."}\nURL: ${url}\nTiêu đề: ${title}`,
        data: {
          url,
          title,
          tab: { id: after.id, url, title, active: true },
          action: action.type,
          element_id: action.id == null ? null : Number(action.id),
          elapsed_ms: Date.now() - started,
        },
      };
    }

    if (command === "browser_highlight") {
      const id = Number(args.id);
      if (!Number.isFinite(id)) return { ok: false, message: "Thiếu id phần tử." };
      const res = await pageMessage(tab.id, {
        type: "vvc:overlay",
        op: "guide",
        id,
        text: String(args.text || "Làm theo vùng được khoanh."),
        step: Number(args.step || 1),
        total: Number(args.total || 1),
      });
      return {
        ok: !!(res && res.ok),
        message: (res && res.message) || (res && res.ok ? "Đã khoanh vùng." : "Không khoanh được vùng."),
        data: { tab: tabInfo(tab), element_id: id },
      };
    }

    if (command === "browser_verify") {
      const res = await pageMessage(tab.id, { type: "vvc:snapshot", opts: { maxElements: 60, includeText: true } });
      if (!res || !res.ok) return { ok: false, message: (res && res.message) || "Không đọc được trang." };
      const snap = res.snapshot || {};
      const haystack = [snap.url, snap.title, res.text, JSON.stringify(snap)].join("\n").toLowerCase();
      const checks = [];
      let ok = true;
      if (args.expect_url) {
        const hit = String(snap.url || "").toLowerCase().includes(String(args.expect_url).toLowerCase());
        checks.push(`URL ${hit ? "khớp" : "CHƯA khớp"}`);
        ok = ok && hit;
      }
      if (args.expect_title) {
        const hit = String(snap.title || "").toLowerCase().includes(String(args.expect_title).toLowerCase());
        checks.push(`tiêu đề ${hit ? "khớp" : "CHƯA khớp"}`);
        ok = ok && hit;
      }
      if (args.expect_text) {
        const hit = haystack.includes(String(args.expect_text).toLowerCase());
        checks.push(`văn bản ${hit ? "tìm thấy" : "CHƯA tìm thấy"}`);
        ok = ok && hit;
      }
      return {
        ok: true,
        message: `[KIỂM CHỨNG] ${ok ? "ĐẠT" : "CHƯA ĐẠT"} — ${checks.join(" · ") || "không có tiêu chí"}\nURL: ${snap.url || tab.url}\nTiêu đề: ${snap.title || tab.title || ""}`,
        data: { found: ok, snapshot: snap, tab: tabInfo({ ...tab, url: snap.url || tab.url, title: snap.title || tab.title }) },
      };
    }

    return { ok: false, message: `Lệnh trình duyệt không hỗ trợ: ${command}` };
  }

  async function postResult(id, result) {
    await fetch(`${BRIDGE}/browser/result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        ok: !!result.ok,
        message: clean(result.message, 4000),
        data: result.data && typeof result.data === "object" ? result.data : {},
      }),
    });
  }

  async function loop() {
    for (;;) {
      try {
        const params = new URLSearchParams({ wait: "20" });
        try {
          const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          const tab = tabs && tabs[0];
          if (tab) {
            if (tab.url) params.set("url", tab.url);
            if (tab.title) params.set("title", tab.title);
            if (tab.id != null) params.set("tab_id", String(tab.id));
          }
        } catch (_) { /* trình duyệt chưa cho đọc tab */ }
        const res = await fetch(`${BRIDGE}/browser/poll?${params.toString()}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(26000),
        });
        if (res.status === 204) continue;
        if (!res.ok) {
          await sleep(2500);
          continue;
        }
        const cmd = await res.json();
        let result;
        try {
          result = await run(cmd);
        } catch (e) {
          result = { ok: false, message: String((e && e.message) || e) };
        }
        try { await postResult(cmd.id, result); } catch (_) { /* Bridge tắt */ }
      } catch (_) {
        await sleep(2500);
      }
    }
  }

  loop();
})();