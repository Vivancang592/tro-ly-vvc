// Vòng lặp tác tử: model nhìn trang -> chọn một hành động -> thực hiện -> nhìn lại trang ... cho tới khi xong.
// Chạy trong thanh bên. Model điều khiển bằng khối JSON trong câu trả lời nên model local nhỏ cũng dùng được:
//   ```action
//   {"type":"click","id":12}
//   ```
// Giao diện (bong bóng chat, hộp xác nhận) do sidepanel.js cung cấp qua đối tượng `ui`.
(() => {
  const PAGE_ACTIONS = new Set(["click", "type", "select", "press_key", "scroll", "hover", "focus", "read_text", "wait", "wait_for", "dismiss"]);
  const NAV_ACTIONS = new Set(["open_url", "new_tab", "back", "forward", "reload"]);
  const TAB_ACTIONS = new Set(["list_tabs", "switch_tab"]);
  const ALL_ACTIONS = new Set([...PAGE_ACTIONS, ...NAV_ACTIONS, ...TAB_ACTIONS, "look", "find", "guide"]);
  const SAFE_WHEN_GUIDE_ONLY = new Set(["scroll", "read_text", "wait", "wait_for", "look", "find", "list_tabs", "guide"]);
  const FIELDS = ["type", "id", "text", "submit", "clear", "value", "label", "key", "direction", "amount", "ms", "timeout", "max_chars", "url", "scope", "step", "total", "index", "role"];
  const FILES = ["snapshot.js", "overlay.js", "actions.js"];
  const AD_FRAME = /doubleclick|googlesyndication|adservice|adsystem|amazon-adsystem|googletagmanager|facebook\.com\/(tr|plugins)|adnxs|taboola|outbrain/i;
  const MAX_TAIL_PAIRS = 5;

  // ---------- Lời nhắc hệ thống cho chế độ điều khiển trình duyệt ----------
  function buildSystemExtra(guideOnly, withImage = false) {
    const lines = [
      "BẠN ĐANG ĐIỀU KHIỂN TRÌNH DUYỆT của người dùng qua tiện ích Trợ Lý Vvc.",
      "Mỗi lượt bạn nhận [TRẠNG THÁI TRANG] gồm: tiêu đề và địa chỉ trang, vị trí cuộn, POPUP đang mở (nếu có, kèm NỘI DUNG popup), danh sách phần tử bấm/nhập đang thấy (số trong [ ] là id), vùng cuộn được, khung nhúng (iframe) và văn bản trên trang. Chỉ dùng id có trong danh sách MỚI NHẤT; id có thể đổi khi trang thay đổi.",
      "Để thao tác: viết một câu ngắn nói bạn định làm gì, rồi MỘT khối hành động duy nhất:",
      "```action",
      '{"type":"click","id":12}',
      "```",
      "Sau mỗi hành động bạn nhận kết quả và trạng thái trang mới rồi làm tiếp. Khi đã xong việc, hoặc cần hỏi người dùng, hãy trả lời bình thường và KHÔNG kèm khối action.",
      "Các hành động:",
      '- click {id} | type {id, text, submit?: true, clear?: false} | select {id, value} | press_key {key: Enter|Escape|ArrowDown|ArrowUp|ArrowLeft|ArrowRight|Backspace|Home|End|PageDown|PageUp, id?} | hover {id} | focus {id}',
      '- scroll {direction: "up"|"down"|"top"|"bottom", amount?, id?} (id là vùng cuộn trong danh sách "Vùng cuộn được") | read_text {id?, max_chars?} | wait {ms} | wait_for {text, timeout?}',
      '- find {text, role?}: TÌM phần tử theo chữ trên TOÀN trang kể cả phần ngoài màn hình hay bị cuộn khuất; kết quả có id để bấm ngay (bấm sẽ tự cuộn tới)',
      '- look {scope?: "page"}: xem lại trang (scope "page" liệt kê cả phần tử ngoài màn hình)',
      "- dismiss: đóng popup đang mở (bấm nút đóng/hủy trong popup, không bao giờ bấm nút xác nhận)",
      "- open_url {url} | new_tab {url} | back | forward | reload | list_tabs | switch_tab {index}",
      "- guide {id, text, step, total}: khoanh phần tử trên màn hình và nhờ người dùng TỰ bấm vào; hệ thống chờ họ bấm xong rồi báo lại cho bạn.",
      "QUY TẮC:",
      "- Khi có [POPUP ĐANG MỞ]: ĐỌC nội dung popup trước, xử lý popup (bấm nút trong popup, hoặc dismiss nếu chỉ là quảng cáo/thông báo) rồi mới thao tác trang chính. Popup chặn thì phần tử phía sau chưa bấm được.",
      "- Nếu KHÔNG thấy nút cần bấm: (1) dùng find với chữ trên nút, (2) cuộn vùng cuộn được hoặc cuộn trang rồi nhìn lại, (3) look với scope page, (4) nếu nút chỉ có biểu tượng thì xem phần \"gợi ý\" của phần tử. Chỉ kết luận không có sau khi đã thử các cách đó.",
      "- Chỉ làm đúng điều người dùng yêu cầu. Không đoán id. Không tự nhập mật khẩu, thẻ thanh toán, mã xác thực; nếu cần đăng nhập hãy nhờ người dùng tự làm.",
      "- Mỗi lượt chỉ MỘT hành động. Nếu hành động lỗi, đọc thông báo lỗi rồi thử cách khác, đừng lặp lại y nguyên.",
      '- Nếu người dùng nói "hướng dẫn", "chỉ cho tôi", "ở đâu": dùng guide từng bước (mỗi lần một nút) thay vì tự bấm. Nếu họ nói "làm giúp", "hãy bấm", "hãy mở": tự thao tác.',
      "- Hành động nhạy cảm (đăng bài, gửi, xóa, thanh toán) sẽ được hỏi người dùng xác nhận trước; đừng né tránh.",
      "- Khi một thao tác mở tab hoặc cửa sổ mới, hệ thống tự chuyển sang tab đó và báo cho bạn; dùng list_tabs / switch_tab để quay lại tab khác.",
      "- Khi nói về giao diện, chỉ nhắc tới nút/ô có thật trong danh sách trạng thái trang, dùng đúng tên hiển thị của chúng."
    ];
    if (withImage) lines.push("- Mỗi lượt có thể kèm ẢNH CHỤP màn hình mới nhất của trang. Hãy dùng ảnh khi phần chữ không đủ: phần vẽ bằng canvas, bản đồ, ảnh, video, hoặc nút chỉ có biểu tượng. Ảnh của các lượt trước đã được lược bỏ.");
    if (guideOnly) lines.push("- CHẾ ĐỘ CHỈ HƯỚNG DẪN ĐANG BẬT: tuyệt đối KHÔNG dùng click, type, select, press_key, hover, focus, dismiss, open_url, new_tab, back, forward, reload, switch_tab. Chỉ dùng guide, scroll, read_text, look, find, list_tabs, wait.");
    return lines.join("\n");
  }

  // ---------- Đọc hành động trong câu trả lời của model ----------
  function extractAction(reply) {
    let parseError = null;
    const fence = /```([a-zA-Z]*)[ \t]*\r?\n?([\s\S]*?)```/g;
    let m;
    while ((m = fence.exec(reply))) {
      const lang = m[1].toLowerCase();
      if (lang !== "action" && lang !== "json" && lang !== "") continue;
      const body = m[2].trim();
      if (lang !== "action" && !/"type"\s*:/.test(body)) continue;
      try {
        const obj = JSON.parse(body);
        if (obj && ALL_ACTIONS.has(obj.type)) return { action: obj, text: reply.slice(0, m.index).trim() };
        if (lang === "action") parseError = `Hành động "${obj && obj.type}" không tồn tại.`;
      } catch (_) {
        if (lang === "action") parseError = "Khối action không phải JSON hợp lệ.";
      }
    }
    // Dự phòng: khối action bị cắt cụt (thiếu dấu ``` đóng) hoặc JSON trần
    const open = reply.match(/```action\s*(\{[\s\S]*\})\s*$/i);
    const bare = open || reply.match(/\{\s*"type"\s*:\s*"[a-z_]+"[^{}]*\}/);
    if (bare) {
      try {
        const obj = JSON.parse(open ? open[1] : bare[0]);
        if (obj && ALL_ACTIONS.has(obj.type)) return { action: obj, text: reply.slice(0, bare.index).trim() };
      } catch (_) { /* bỏ qua */ }
    }
    return { action: null, text: reply.trim(), parseError };
  }

  // Phần chữ hiển thị cho người dùng: bỏ khối action (kể cả khi đang gõ dở)
  function visibleText(full) {
    return full
      .replace(/```action[\s\S]*$/i, "")
      .replace(/```json\s*\{\s*"type"[\s\S]*$/i, "")
      .replace(/\{\s*"type"\s*:\s*"[a-z_]*[\s\S]*$/, "")
      .trim();
  }

  // ---------- Tiện ích ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const fail = (message) => ({ ok: false, message });
  const good = (message, extra = {}) => ({ ok: true, message, ...extra });

  function checkAbort(signal) {
    if (signal && signal.aborted) throw new DOMException("Đã dừng", "AbortError");
  }

  function userError(message) {
    const e = new Error(message);
    e.userMessage = message;
    return e;
  }

  function sendToTab(tabId, msg, ms = 20000, frameId = null) {
    return Promise.race([
      chrome.tabs.sendMessage(tabId, msg, frameId != null ? { frameId } : undefined),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Trang không phản hồi")), ms))
    ]);
  }

  async function activeTab() {
    let [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!t) [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return t;
  }

  // Liệt kê các khung (trang chính + iframe) của tab và cho biết khung nào đã có script
  async function listFrames(tabId) {
    try {
      const res = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => ({ injected: !!(window.__vvc && window.__vvc.listener), w: innerWidth, h: innerHeight, url: location.href })
      });
      return res.map((r) => ({ frameId: r.frameId, ...(r.result || {}) }));
    } catch (_) { return []; }
  }

  async function ensureInjectedAll(tabId) {
    let frames = await listFrames(tabId);
    if (!frames.length) {                                    // lần đầu, hoặc trang không cho phép (báo lỗi ở đây)
      await chrome.scripting.executeScript({ target: { tabId }, files: FILES });
      frames = await listFrames(tabId);
    }
    const missing = frames.filter((f) => !f.injected).map((f) => f.frameId);
    if (missing.length) {
      try { await chrome.scripting.executeScript({ target: { tabId, frameIds: missing }, files: FILES }); } catch (_) { /* khung không cho phép */ }
      frames = await listFrames(tabId);
    }
    return frames
      .filter((f) => f.injected && (f.frameId === 0 || ((f.w || 0) >= 100 && (f.h || 0) >= 50 && !AD_FRAME.test(f.url || ""))))
      .sort((x, y) => (x.frameId === 0 ? -1 : y.frameId === 0 ? 1 : x.frameId - y.frameId))
      .slice(0, 9);
  }

  // Mỗi khung có dải id riêng: khung số k dùng id từ k*1000+1. Từ id suy ra khung để gửi lệnh đúng chỗ.
  function newFrameState() { return { idx: new Map(), rev: new Map(), next: 0 }; }
  function frameIndexOf(st, frameId) {
    if (!st.idx.has(frameId)) { st.idx.set(frameId, st.next); st.rev.set(st.next, frameId); st.next++; }
    return st.idx.get(frameId);
  }
  function frameOfId(st, id) {
    const f = st.rev.get(Math.floor((Number(id) - 1) / 1000));
    return f == null ? 0 : f;
  }
  const hostOf = (u) => { try { return new URL(u).host || "nội tuyến"; } catch (_) { return "nội tuyến"; } };
  const short = (s, n = 70) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);

  // Chờ trang tải xong sau khi chuyển trang
  async function settle(tabId, { minWait = 400, max = 20000 } = {}) {
    await sleep(minWait);
    const t0 = Date.now();
    while (Date.now() - t0 < max) {
      let t;
      try { t = await chrome.tabs.get(tabId); } catch (_) { return; }
      if (t.status === "complete") break;
      await sleep(250);
    }
    await sleep(300);
  }

  async function settleIfLoading(tabId) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t.status !== "complete") await settle(tabId, { minWait: 0 });
    } catch (_) { /* tab đã đóng */ }
  }

  function normalizeUrl(raw) {
    let s = String(raw || "").trim();
    if (!s) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;
    try {
      const u = new URL(s);
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
    } catch (_) { return null; }
  }

  // Chụp trang (và mọi iframe) rồi đổi thành văn bản cho model
  async function observe(tabId, opts, st) {
    let tab;
    try { tab = await chrome.tabs.get(tabId); } catch (_) { throw userError("Tab đang thao tác đã bị đóng."); }
    if (!/^(https?|file):/i.test(tab.url || "")) {
      return `Trang hiện tại (${tab.url || "không rõ"}) không cho phép điều khiển. Bạn chỉ có thể dùng open_url hoặc new_tab để mở một trang web (http/https).`;
    }
    let frames;
    try {
      frames = await ensureInjectedAll(tabId);
    } catch (e) {
      const hint = /^file:/i.test(tab.url) ? " Với trang file:// cần bật 'Allow access to file URLs' cho extension trong chrome://extensions." : "";
      return `Không thao tác được trên trang này (${(e && e.message) || e}).${hint} Bạn có thể dùng open_url để mở trang khác.`;
    }
    const parts = [];
    for (const f of frames) {
      const idx = frameIndexOf(st, f.frameId);
      try {
        const r = await sendToTab(tabId, { type: "vvc:snapshot", opts: { ...opts, idBase: idx * 1000 } }, 15000, f.frameId);
        if (!r || !r.ok) continue;
        if (f.frameId === 0) parts.unshift(r.text);
        else if (r.snapshot && (r.snapshot.elements.length || r.snapshot.dialog)) parts.push(`--- Nội dung trong khung nhúng (iframe) ${hostOf(f.url)} ---\n${r.text}`);
      } catch (_) { /* khung không phản hồi: bỏ qua */ }
    }
    return parts.join("\n\n") || "Không chụp được trang.";
  }

  function waitGuide(tabId, signal, ms) {
    return new Promise((resolve) => {
      const kinds = { "vvc:guide-done": "done", "vvc:guide-skip": "skip", "vvc:guide-exit": "exit" };
      let t = 0;
      const finish = (k) => {
        chrome.runtime.onMessage.removeListener(onMsg);
        clearTimeout(t);
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve(k);
      };
      const onMsg = (msg, sender) => {
        if (!msg || !sender || !sender.tab || sender.tab.id !== tabId) return;
        const k = kinds[msg.type];
        if (k) finish(k);
      };
      const onAbort = () => finish("stop");
      chrome.runtime.onMessage.addListener(onMsg);
      t = setTimeout(() => finish("timeout"), ms);
      if (signal) {
        if (signal.aborted) return finish("stop");
        signal.addEventListener("abort", onAbort);
      }
    });
  }

  function validate(a) {
    const needId = ["click", "type", "select", "hover", "focus"];
    if (needId.includes(a.type) && !Number.isFinite(Number(a.id))) return `Hành động ${a.type} cần "id" là số lấy từ danh sách phần tử.`;
    if (a.type === "type" && typeof a.text !== "string") return 'Hành động type cần "text" (chuỗi).';
    if (a.type === "select" && a.value == null && a.label == null) return 'Hành động select cần "value".';
    if (a.type === "press_key" && !a.key) return 'Hành động press_key cần "key".';
    if (a.type === "wait_for" && !a.text) return 'Hành động wait_for cần "text".';
    if (a.type === "find" && !String(a.text || "").trim()) return 'Hành động find cần "text" (chữ cần tìm).';
    if (a.type === "switch_tab" && !Number.isFinite(Number(a.index))) return 'Hành động switch_tab cần "index" (số thứ tự tab trong list_tabs).';
    return null;
  }

  function pick(a) {
    const out = {};
    for (const k of FIELDS) if (a[k] !== undefined) out[k] = a[k];
    if (out.id !== undefined) out.id = Number(out.id);
    return out;
  }

  // Ghép tin nhắn gửi model: lịch sử + (các lượt thao tác) và CHỈ ảnh chụp trang mới nhất
  function compose(history, tail, snap, image = null) {
    const msgs = history.map((m) => ({ ...m }));
    const last = msgs.length - 1;
    const withImage = (msg) => (image ? { ...msg, attachments: [image, ...(msg.attachments || [])] } : msg);
    if (last < 0 || msgs[last].role !== "user") {
      msgs.push(withImage({ role: "user", content: `[TRẠNG THÁI TRANG]\n${snap}` }));
      return msgs;
    }
    if (!tail.length) {
      msgs[last] = withImage({ ...msgs[last], content: `${msgs[last].content}\n\n[TRẠNG THÁI TRANG]\n${snap}` });
      return msgs;
    }
    tail.forEach((t, i) => {
      if (t.role === "assistant") msgs.push({ role: "assistant", content: t.content });
      else if (i === tail.length - 1) msgs.push(withImage({ role: "user", content: `${t.head}\n\n[TRẠNG THÁI TRANG MỚI]\n${snap}` }));
      else msgs.push({ role: "user", content: `${t.head.slice(0, 400)}\n(ảnh chụp trang cũ đã lược bỏ)` });
    });
    return msgs;
  }

  // ---------- Chạy ----------
  async function run({ history, guideOnly = false, signal, callModel, ui, cloud = false, maxSteps }) {
    const limit = maxSteps || (cloud ? 30 : 15);
    const systemExtra = buildSystemExtra(guideOnly, cloud);
    const baseOpts = { maxElements: cloud ? 220 : 100 };
    const tail = [];
    const done = [];
    let bannerOn = false;
    let lastKey = "", repeat = 0, parseErrors = 0;

    const first = await activeTab();
    if (!first || first.id == null) throw userError("Không tìm thấy tab đang mở để thao tác.");
    let tabId = first.id;
    let st = newFrameState();
    const tabStack = [];                                  // các tab đã rời đi, để quay lại khi tab hiện tại đóng
    const created = [];
    const onCreated = (t) => created.push({ id: t.id, opener: t.openerTabId, at: Date.now() });
    chrome.tabs.onCreated.addListener(onCreated);

    const banner = async (text) => { try { await sendToTab(tabId, { type: "vvc:overlay", op: "banner", text }, 3000, 0); } catch (_) {} };
    const clearOverlay = async () => {
      for (const frameId of Array.from(st.idx.keys())) { try { await sendToTab(tabId, { type: "vvc:overlay", op: "clear" }, 3000, frameId); } catch (_) {} }
    };

    // Ảnh chụp màn hình mới nhất, chỉ gửi cho model đám mây
    let shot = null;
    async function capture() {
      if (!cloud) return null;
      try {
        const t = await chrome.tabs.get(tabId);
        if (!t || !t.active || t.windowId == null || !/^(https?|file):/i.test(t.url || "")) return null;
        const dataUrl = await chrome.tabs.captureVisibleTab(t.windowId, { format: "jpeg", quality: 55 });
        const base64 = String(dataUrl || "").split(",")[1] || "";
        return base64 ? { name: "anh-chup-man-hinh.jpg", mime: "image/jpeg", kind: "image", base64 } : null;
      } catch (_) { return null; }
    }

    // Chụp trang; nếu tab đã đóng thì quay lại tab trước
    async function look(opts) {
      try {
        const text = await observe(tabId, opts, st);
        shot = await capture();
        return text;
      } catch (e) {
        if (e && e.userMessage && /đã bị đóng/.test(e.userMessage) && tabStack.length) {
          tabId = tabStack.pop();
          st = newFrameState();
          const text = await observe(tabId, opts, st);
          shot = await capture();
          return "(Tab trước đã đóng nên tôi quay lại tab trước đó.)\n" + text;
        }
        throw e;
      }
    }

    // Thao tác vừa mở tab/cửa sổ mới (popup đăng nhập, liên kết target=_blank...): chuyển sang đó
    async function followNewTab(since) {
      const fresh = created.filter((c) => c.at >= since && c.id !== tabId && (c.opener === tabId || c.opener == null)).pop();
      if (!fresh) return "";
      let t;
      try { t = await chrome.tabs.get(fresh.id); } catch (_) { return ""; }
      tabStack.push(tabId);
      tabId = fresh.id;
      st = newFrameState();
      await settle(tabId);
      try { t = await chrome.tabs.get(tabId); } catch (_) { /* giữ bản cũ */ }
      return ` Thao tác này đã mở tab mới nên tôi chuyển sang đó: "${short(t && t.title, 50)}" (${short(t && t.url, 70)}).`;
    }

    async function doGuide(a) {
      if (!Number.isFinite(Number(a.id))) return fail('guide cần "id" của phần tử cần khoanh.');
      const r = await sendToTab(tabId, { type: "vvc:overlay", op: "guide", id: Number(a.id), text: String(a.text || ""), step: a.step, total: a.total }, 20000, frameOfId(st, a.id));
      if (!r || !r.ok) return fail((r && r.message) || "Không khoanh được phần tử.");
      ui.step("Đang chờ bạn bấm vào phần được khoanh vàng trên trang…", "wait");
      const ev = await waitGuide(tabId, signal, 10 * 60 * 1000);
      await clearOverlay();
      if (ev === "done") { await sleep(500); await settleIfLoading(tabId); return good(`Người dùng đã bấm vào phần được khoanh [${a.id}].`); }
      if (ev === "skip") return good("Người dùng bỏ qua bước này.");
      const endText = ev === "exit" ? "Đã dừng hướng dẫn theo ý bạn." : ev === "timeout" ? "Hết thời gian chờ nên tôi dừng hướng dẫn." : "";
      return { ok: true, message: endText || "Đã dừng.", endRun: true, endText };
    }

    async function doNav(a) {
      try {
        if (a.type === "open_url" || a.type === "new_tab") {
          const url = normalizeUrl(a.url);
          if (!url) return fail("URL không hợp lệ (chỉ cho phép http/https).");
          if (a.type === "open_url") {
            await chrome.tabs.update(tabId, { url });
            await settle(tabId);
            return good(`Đã mở ${url}.`);
          }
          const t = await chrome.tabs.create({ url, active: true });
          tabStack.push(tabId);
          tabId = t.id;
          st = newFrameState();
          await settle(tabId);
          return good(`Đã mở tab mới: ${url}.`);
        }
        if (a.type === "back") await chrome.tabs.goBack(tabId);
        else if (a.type === "forward") await chrome.tabs.goForward(tabId);
        else await chrome.tabs.reload(tabId);
        await settle(tabId);
        return good(a.type === "back" ? "Đã quay lại trang trước." : a.type === "forward" ? "Đã sang trang kế." : "Đã tải lại trang.");
      } catch (e) {
        return fail(`Không thực hiện được ${a.type}: ${(e && e.message) || e}`);
      }
    }

    async function doListTabs() {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      const lines = tabs.slice(0, 20).map((t, i) => `${i}: ${t.id === tabId ? "(đang thao tác) " : ""}"${short(t.title, 50)}" — ${short(t.url, 80)}`);
      return good(`Có ${tabs.length} tab trong cửa sổ này.`, { text: lines.join("\n"), label: "Danh sách tab (dùng switch_tab với số thứ tự)" });
    }

    async function doSwitchTab(a) {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      const t = tabs[Number(a.index)];
      if (!t) return fail(`Không có tab số ${a.index}. Hãy dùng list_tabs để xem danh sách.`);
      if (t.id === tabId) return good("Đang ở đúng tab đó rồi.");
      await chrome.tabs.update(t.id, { active: true });
      tabStack.push(tabId);
      tabId = t.id;
      st = newFrameState();
      await settle(tabId, { minWait: 200 });
      return good(`Đã chuyển sang tab ${a.index}: "${short(t.title, 50)}".`);
    }

    // Tìm theo chữ trên toàn trang, ở mọi khung đã biết
    async function doFind(a) {
      const text = String(a.text || "").trim();
      frameIndexOf(st, 0);
      const blocks = [];
      let total = 0;
      for (const [frameId, idx] of Array.from(st.idx.entries()).sort((x, y) => x[1] - y[1])) {
        try {
          const r = await sendToTab(tabId, { type: "vvc:find", opts: { text, role: a.role || "", max: 12, idBase: idx * 1000 } }, 15000, frameId);
          if (r && r.ok && r.res.total) { total += r.res.total; blocks.push((st.idx.size > 1 ? `(${idx === 0 ? "trang chính" : "khung nhúng #" + idx})\n` : "") + r.text); }
        } catch (_) { /* khung không phản hồi */ }
      }
      if (!total) return good(`Tìm "${text}": không thấy phần tử nào khớp trên toàn trang (kể cả ngoài màn hình). Thử chữ ngắn hơn hoặc cách viết khác.`);
      return good(`Tìm "${text}": ${total} kết quả.`, { text: blocks.join("\n"), label: "Kết quả tìm (dùng id để bấm)" });
    }

    async function doDismiss() {
      let last = null;
      frameIndexOf(st, 0);
      for (const [frameId] of Array.from(st.idx.entries()).sort((x, y) => x[1] - y[1])) {
        try {
          const r = await sendToTab(tabId, { type: "vvc:act", action: { type: "dismiss" } }, 15000, frameId);
          if (r && r.dismissed) { await settleIfLoading(tabId); return r; }
          last = last || r;
        } catch (_) { /* khung không phản hồi */ }
      }
      await settleIfLoading(tabId);
      return last || fail("Không đóng được popup.");
    }

    async function execute(a) {
      const type = a.type;
      if (guideOnly && !SAFE_WHEN_GUIDE_ONLY.has(type)) {
        return fail("Chế độ CHỈ HƯỚNG DẪN đang bật nên không được tự thao tác. Hãy dùng guide để chỉ cho người dùng tự bấm.");
      }
      if (type === "look") return good("Đã xem lại trang.");
      if (type === "guide") return doGuide(a);
      if (type === "find") { const bad = validate(a); return bad ? fail(bad) : doFind(a); }
      if (type === "list_tabs") return doListTabs();
      if (type === "switch_tab") { const bad = validate(a); return bad ? fail(bad) : doSwitchTab(a); }
      if (NAV_ACTIONS.has(type)) return doNav(a);
      if (type === "dismiss") return doDismiss();

      const act = pick(a);
      const bad = validate(act);
      if (bad) return fail(bad);
      const fid = act.id != null ? frameOfId(st, act.id) : 0;

      let assess = null;
      try { assess = await sendToTab(tabId, { type: "vvc:assess", action: act }, 5000, fid); } catch (_) { /* trang vừa đổi: bỏ qua */ }
      if (assess && assess.risky) {
        const allow = await ui.confirm({ reason: assess.reason, target: assess.target, action: act });
        checkAbort(signal);
        if (!allow) return { ok: false, message: "Người dùng đã TỪ CHỐI thao tác này.", endRun: true, endText: "Đã hủy thao tác theo ý bạn. Bạn muốn làm gì tiếp?" };
      }
      try {
        const r = await sendToTab(tabId, { type: "vvc:act", action: act }, 30000, fid);
        if (!r) return fail("Trang không phản hồi.");
        await settleIfLoading(tabId);
        return r;
      } catch (e) {
        // Cú bấm làm trang chuyển đi nên không kịp trả lời: coi như đã thực hiện
        if (["click", "press_key", "type"].includes(type)) {
          await settle(tabId);
          return good("Đã thực hiện; trang đang chuyển hoặc tải lại.");
        }
        return fail(`Không thao tác được: ${(e && e.message) || e}`);
      }
    }

    try {
      let obs = await look(baseOpts);

      for (let step = 0; step < limit; step++) {
        checkAbort(signal);
        const turn = ui.turn();
        let shown = "";
        let reply;
        try {
          reply = await callModel(compose(history, tail, obs, shot), { systemExtra, onText: (t) => { shown = visibleText(t); turn.update(shown); } });
        } catch (e) {
          if (e && e.name === "AbortError") { turn.finish(shown); throw e; }
          turn.remove();
          e.stepsDone = done.length;
          throw e;
        }

        const { action, text, parseError } = extractAction(reply);

        if (!action) {
          if (parseError && parseErrors < 2) {   // model viết sai khối action: báo lại để nó sửa
            parseErrors++;
            turn.remove();
            tail.push({ role: "assistant", content: reply }, { role: "user", head: `[LỖI] ${parseError} Hãy viết lại đúng một khối \`\`\`action chứa JSON hợp lệ, hoặc trả lời bình thường nếu đã xong.` });
            continue;
          }
          const final = visibleText(reply) || text;
          turn.finish(final);
          return { text: final, steps: done };
        }
        parseErrors = 0;
        turn.finish(text);

        const key = JSON.stringify(action);
        repeat = key === lastKey ? repeat + 1 : 1;
        lastKey = key;
        if (repeat >= 3) {
          const msg = "Tôi đang lặp lại cùng một thao tác nhiều lần mà không có tiến triển nên dừng lại. Bạn có thể mô tả rõ hơn hoặc tự thao tác bước này.";
          ui.step(msg, "fail");
          return { text: msg, steps: done };
        }

        if (!bannerOn && (!SAFE_WHEN_GUIDE_ONLY.has(action.type) || action.type === "guide")) {
          bannerOn = true;
          await banner(guideOnly ? "Trợ Lý Vvc đang hướng dẫn…" : "Trợ Lý Vvc đang thao tác…");
        }

        const t0 = Date.now() - 500;
        const res = await execute(action);
        checkAbort(signal);
        if (res.ok && !res.endRun && (PAGE_ACTIONS.has(action.type) || action.type === "guide")) {
          const note = await followNewTab(t0);
          if (note) res.message += note;
        }

        ui.step(res.message, res.ok ? "ok" : "fail");
        if (res.ok && !res.endRun && action.type !== "look" && action.type !== "wait" && action.type !== "find" && action.type !== "list_tabs") done.push(res.message.replace(/\.$/, ""));
        if (res.endRun) return { text: res.endText, steps: done };

        obs = await look(action.type === "look" && action.scope === "page" ? { ...baseOpts, scope: "page", maxElements: cloud ? 400 : 150 } : baseOpts);
        if (bannerOn) await banner(guideOnly ? "Trợ Lý Vvc đang hướng dẫn…" : "Trợ Lý Vvc đang thao tác…");

        const head = `[KẾT QUẢ HÀNH ĐỘNG] ${JSON.stringify(pick(action))}\n${res.ok ? "Thành công" : "THẤT BẠI"}: ${res.message}` +
          (res.text ? `\n${res.label || "Nội dung đọc được"}:\n${res.text}` : "");
        tail.push({ role: "assistant", content: reply }, { role: "user", head });
        while (tail.length > MAX_TAIL_PAIRS * 2) tail.splice(0, 2);
      }

      const msg = `Đã đạt giới hạn ${limit} bước cho một yêu cầu nên tôi dừng lại. Bạn muốn tôi làm tiếp không?`;
      ui.step(msg, "fail");
      return { text: msg, steps: done };
    } catch (e) {
      if (e && e.name === "AbortError") return { text: "", steps: done, stopped: true };
      throw e;
    } finally {
      chrome.tabs.onCreated.removeListener(onCreated);
      if (bannerOn) await banner(null);
      await clearOverlay();
    }
  }

  window.VvcAgent = { run, extractAction, visibleText, buildSystemExtra, compose };
})();
