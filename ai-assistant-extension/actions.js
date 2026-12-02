// Thao tác trên trang (bấm, nhập, chọn, cuộn, đọc...) và bộ nhận lệnh từ thanh bên.
// Chèn sau snapshot.js và overlay.js. Mọi lệnh gửi tới trang có tiền tố "vvc:".
(() => {
  const NS = (window.__vvc = window.__vvc || {});

  class ActionError extends Error {}
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s, max = 80) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
  const ok = (message, extra = {}) => ({ ok: true, message, url: location.href, title: document.title, ...extra });

  // ---------- Đánh giá mức nhạy cảm (giao diện phải hỏi người dùng trước khi thực hiện) ----------
  const RISKY_WORDS = [
    "đăng bài", "đăng tin", "đăng xuất", "đăng ký", "gửi", "xóa", "xoá", "gỡ", "thanh toán", "mua", "đặt hàng",
    "xác nhận", "hủy", "huỷ", "chuyển tiền", "chuyển khoản", "rút tiền",
    "publish", "post", "send", "submit", "delete", "remove", "pay", "buy", "purchase", "order", "confirm",
    "checkout", "unsubscribe", "transfer", "withdraw", "sign out", "log out", "logout", "deactivate"
  ];
  const RISKY = new RegExp("(?<![\\p{L}])(" + RISKY_WORDS.map((w) => w.replace(/ /g, "\\s+")).join("|") + ")(?![\\p{L}])", "iu");
  const RISKY_URL = /(log-?out|sign-?out|delete|remove|checkout|payment|unsubscribe)/i;

  const labelOf = (el) => {
    const d = NS.describe(el);
    const own = el.type === "submit" || el.type === "button" ? el.value : "";
    return clean([d.name, el.getAttribute("aria-label"), el.getAttribute("title"), own].filter(Boolean).join(" "), 160);
  };

  NS.assess = function (a) {
    if (!["click", "type", "press_key"].includes(a.type)) return { risky: false };
    const el = a.id != null ? NS.getElement(a.id) : document.activeElement;
    if (!el || el === document.body) return { risky: false };
    const d = NS.describe(el);
    const target = { role: d.role, name: d.name };
    const fail = (reason) => ({ risky: true, reason, target });

    if (a.type === "click" || (a.type === "press_key" && /^(Enter|Space)$/i.test(a.key || ""))) {
      const label = labelOf(el);
      if (RISKY.test(label)) return fail(`Nút "${d.name || label}" có vẻ là thao tác khó hoàn tác (đăng, gửi, xóa, thanh toán...).`);
      if (el.tagName === "A" && el.href && RISKY_URL.test(el.href)) return fail(`Liên kết "${d.name}" dẫn tới thao tác nhạy cảm (${clean(el.href, 60)}).`);
    } else if (a.type === "type" && a.submit && el.form) {
      const btn = el.form.querySelector("button[type=submit],input[type=submit],button:not([type])");
      if (btn && RISKY.test(labelOf(btn))) return fail(`Nhập xong sẽ gửi biểu mẫu qua nút "${NS.describe(btn).name}".`);
    }
    return { risky: false };
  };

  // ---------- Tiện ích ----------
  function need(id) {
    const el = NS.getElement(id);
    if (!el) throw new ActionError(`Không tìm thấy phần tử [${id}]. Trang có thể đã thay đổi, hãy chụp lại màn hình.`);
    return el;
  }

  const brief = (el) => {
    const d = NS.describe(el);
    return `[${d.id}] ${d.role}${d.name ? ` "${d.name}"` : ""}`;
  };

  // Cuộn tới phần tử, kiểm tra thấy được và không bị che
  async function ready(el) {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    await sleep(80);
    const r = NS.visibleRect(el);
    if (!r) throw new ActionError(`Phần tử ${brief(el)} đang bị ẩn hoặc không có kích thước.`);
    const b = NS.blockerOf(el, r);
    if (b) {
      const bd = NS.describe(b);
      throw new ActionError(`Phần tử ${brief(el)} đang bị che bởi ${bd.tag}${bd.name ? ` "${bd.name}"` : ""} (có thể là hộp thoại hoặc quảng cáo). Hãy xử lý phần che trước.`);
    }
    return r;
  }

  async function showTarget(el) {
    if (NS.overlay) NS.overlay.flash(el, `${NS.describe(el).id}`);
    await sleep(350);   // để người dùng kịp nhìn thấy khung khoanh trước khi thao tác
  }

  function fireMouse(el, types, r) {
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    for (const type of types) {
      const Ctor = type.startsWith("pointer") && typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, {
        bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y,
        button: 0, buttons: /down$/.test(type) ? 1 : 0, pointerId: 1, pointerType: "mouse", isPrimary: true
      }));
    }
  }

  function setNative(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value");
    if (setter && setter.set) setter.set.call(el, value); else el.value = value;   // cách này làm React/Vue nhận ra thay đổi
  }

  const NON_TEXT_INPUT = new Set(["checkbox", "radio", "button", "submit", "reset", "image", "file", "range", "color", "hidden"]);

  // ---------- Các hành động ----------
  async function doClick(a) {
    const el = need(a.id);
    if (el.tagName === "SELECT") throw new ActionError(`${brief(el)} là ô chọn (select). Hãy dùng hành động select kèm giá trị cần chọn.`);
    if (el.disabled || el.getAttribute("aria-disabled") === "true") throw new ActionError(`${brief(el)} đang bị vô hiệu, không bấm được.`);
    const label = brief(el);
    const r = await ready(el);
    await showTarget(el);
    fireMouse(el, ["pointerover", "mouseover", "pointermove", "mousemove", "pointerdown", "mousedown"], r);
    try { el.focus({ preventScroll: true }); } catch (_) {}
    fireMouse(el, ["pointerup", "mouseup"], r);
    el.click();
    await sleep(250);
    const extra = {};
    let msg = `Đã bấm ${label}.`;
    if (el.isConnected && el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
      extra.checked = el.checked;
      msg += el.checked ? " Giờ đang được chọn." : " Giờ đang bỏ chọn.";
    }
    if (el.tagName === "A" && el.target === "_blank") msg += " Liên kết này mở ở tab mới.";
    return ok(msg, extra);
  }

  async function doType(a) {
    const el = need(a.id);
    const tag = el.tagName;
    const isField = tag === "TEXTAREA" || (tag === "INPUT" && !NON_TEXT_INPUT.has((el.type || "text").toLowerCase()));
    if (!isField && !el.isContentEditable) throw new ActionError(`${brief(el)} không phải ô nhập văn bản.`);
    if (NS.isSensitive(el)) throw new ActionError("Không được nhập vào ô mật khẩu, thẻ thanh toán hoặc mã xác thực. Hãy nhờ người dùng tự nhập.");
    if (el.disabled || el.readOnly) throw new ActionError(`${brief(el)} đang bị khóa, không nhập được.`);

    const label = brief(el);
    await ready(el);
    await showTarget(el);
    const text = String(a.text == null ? "" : a.text);
    el.focus({ preventScroll: true });

    if (isField) {
      setNative(el, a.clear === false ? el.value + text : text);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      if (a.clear !== false) {
        const sel = getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      if (!document.execCommand("insertText", false, text)) {
        el.textContent = (a.clear === false ? el.textContent : "") + text;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
      }
    }

    let msg = `Đã nhập ${text.length} ký tự vào ${label}.`;
    if (a.submit) {
      if (el.form && typeof el.form.requestSubmit === "function") el.form.requestSubmit();
      else keyPress(el, "Enter");
      await sleep(300);
      msg += " Đã gửi (Enter).";
    }
    return ok(msg);
  }

  async function doSelect(a) {
    const el = need(a.id);
    if (el.tagName !== "SELECT") throw new ActionError(`${brief(el)} không phải ô chọn (select). Hãy bấm để mở danh sách rồi bấm vào mục cần chọn.`);
    const want = clean(a.value != null ? a.value : a.label, 200).toLowerCase();
    const opts = Array.from(el.options);
    const found = opts.find((o) => o.value.toLowerCase() === want)
      || opts.find((o) => clean(o.text, 200).toLowerCase() === want)
      || opts.find((o) => clean(o.text, 200).toLowerCase().includes(want));
    if (!found) throw new ActionError(`Không có lựa chọn "${a.value != null ? a.value : a.label}" trong ${brief(el)}. Các lựa chọn: ${opts.slice(0, 15).map((o) => `"${clean(o.text, 40)}"`).join(", ")}.`);
    await ready(el);
    await showTarget(el);
    setNative(el, found.value);
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return ok(`Đã chọn "${clean(found.text, 60)}" trong ${brief(el)}.`);
  }

  const KEYS = {
    Enter: { code: "Enter", keyCode: 13 }, Escape: { code: "Escape", keyCode: 27 }, Backspace: { code: "Backspace", keyCode: 8 },
    Delete: { code: "Delete", keyCode: 46 }, " ": { code: "Space", keyCode: 32 }, Space: { code: "Space", keyCode: 32, key: " " },
    ArrowDown: { code: "ArrowDown", keyCode: 40 }, ArrowUp: { code: "ArrowUp", keyCode: 38 },
    ArrowLeft: { code: "ArrowLeft", keyCode: 37 }, ArrowRight: { code: "ArrowRight", keyCode: 39 },
    Home: { code: "Home", keyCode: 36 }, End: { code: "End", keyCode: 35 }, PageDown: { code: "PageDown", keyCode: 34 }, PageUp: { code: "PageUp", keyCode: 33 }
  };

  function keyPress(el, name) {
    const def = KEYS[name];
    if (!def) throw new ActionError(`Phím "${name}" chưa được hỗ trợ. Các phím có thể dùng: ${Object.keys(KEYS).filter((k) => k !== " ").join(", ")}.`);
    const key = def.key || name;
    const init = { key, code: def.code, keyCode: def.keyCode, which: def.keyCode, bubbles: true, cancelable: true, composed: true };
    const down = new KeyboardEvent("keydown", init);
    el.dispatchEvent(down);
    if (name === "Enter" || name === "Space" || name === " ") el.dispatchEvent(new KeyboardEvent("keypress", init));
    el.dispatchEvent(new KeyboardEvent("keyup", init));
    return down;
  }

  async function doPressKey(a) {
    const el = a.id != null ? need(a.id) : (document.activeElement || document.body);
    if (a.id != null) { await ready(el); await showTarget(el); el.focus({ preventScroll: true }); }
    const down = keyPress(el, a.key);
    // Phím giả lập không tự kích hoạt nút/liên kết như phím thật, nên tự bấm thay
    if (!down.defaultPrevented && /^(Enter|Space| )$/.test(a.key) && el.matches && el.matches("button,a[href],summary,[role=button],[role=link]")) el.click();
    await sleep(200);
    return ok(`Đã nhấn phím ${a.key}${a.id != null ? ` trên ${brief(el)}` : ""}.`);
  }

  async function doScroll(a) {
    const dir = a.direction || "down";
    const box = a.id != null ? need(a.id) : null;
    const pos = () => (box
      ? { y: Math.round(box.scrollTop), max: Math.max(0, box.scrollHeight - box.clientHeight) }
      : { y: Math.round(scrollY), max: Math.max(0, Math.round(document.documentElement.scrollHeight - innerHeight)) });
    const before = pos();
    if (dir === "to") {
      if (!box) throw new ActionError('Hành động cuộn "to" cần id của phần tử.');
      box.scrollIntoView({ block: "center", behavior: "instant" });
    } else {
      const scroller = box || window;
      const step = Number(a.amount) > 0 ? Number(a.amount) : Math.round((box ? box.clientHeight : innerHeight) * 0.8);
      if (dir === "top") scroller.scrollTo({ top: 0, behavior: "instant" });
      else if (dir === "bottom") scroller.scrollTo({ top: box ? box.scrollHeight : document.documentElement.scrollHeight, behavior: "instant" });
      else scroller.scrollBy({ top: dir === "up" ? -step : step, behavior: "instant" });
    }
    await sleep(250);
    const after = pos();
    const moved = after.y !== before.y;
    return ok(moved ? `Đã cuộn ${dir}: ${before.y} → ${after.y} / ${after.max}px.` : `Không cuộn được thêm (đang ở ${after.y}/${after.max}px; có thể đã tới đầu/cuối).`, { scrolled: moved, scroll: after });
  }

  async function doHover(a) {
    const el = need(a.id);
    const r = await ready(el);
    await showTarget(el);
    fireMouse(el, ["pointerover", "mouseover", "pointerenter", "mouseenter", "pointermove", "mousemove"], r);
    await sleep(250);
    return ok(`Đã rê chuột lên ${brief(el)}.`);
  }

  async function doFocus(a) {
    const el = need(a.id);
    await ready(el);
    await showTarget(el);
    el.focus({ preventScroll: true });
    return ok(`Đã đặt con trỏ vào ${brief(el)}.`);
  }

  async function doRead(a) {
    const max = Math.min(Number(a.max_chars) || 4000, 20000);
    const el = a.id != null ? need(a.id) : document.body;
    let text = (el.innerText != null ? el.innerText : el.textContent) || "";
    text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    const truncated = text.length > max;
    return ok(truncated ? `Đã đọc ${max}/${text.length} ký tự (còn nữa).` : `Đã đọc ${text.length} ký tự.`, { text: text.slice(0, max), truncated });
  }

  async function doWait(a) {
    await sleep(Math.min(Math.max(Number(a.ms) || 500, 0), 5000));
    return ok("Đã chờ xong.");
  }

  async function doWaitFor(a) {
    const want = clean(a.text, 200).toLowerCase();
    if (!want) throw new ActionError("Thiếu nội dung cần chờ (text).");
    const timeout = Math.min(Math.max(Number(a.timeout) || 8000, 500), 15000);
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (((document.body && document.body.innerText) || "").toLowerCase().includes(want)) return ok(`Đã thấy "${clean(a.text, 60)}" trên trang.`);
      await sleep(200);
    }
    return { ok: false, message: `Chưa thấy "${clean(a.text, 60)}" sau ${timeout} ms.`, url: location.href, title: document.title };
  }

  // Đóng popup đang mở: bấm nút đóng/hủy trong popup, không thấy thì nhấn Escape. Không bao giờ bấm nút xác nhận (OK, Đồng ý...).
  async function doDismiss() {
    const dlg = NS.activeDialog && NS.activeDialog();
    if (!dlg) {
      keyPress(document.activeElement || document.body, "Escape");
      await sleep(250);
      return ok("Không thấy popup nào đang mở; đã nhấn Escape thử.", { dismissed: false });
    }
    const closeText = /^(x|×|✕|✖|✗|đóng|close|hủy|huỷ|cancel|bỏ qua|để sau|không,? cảm ơn|no,? thanks|skip|dismiss|later|not now|maybe later)$/i;
    const closeAttr = /close|dismiss|đóng|cancel/i;
    const cands = Array.from(dlg.el.querySelectorAll("button,[role=button],a,[aria-label],[data-dismiss],[data-bs-dismiss],[class*=close],[class*=Close],[class*=dismiss]"));
    let pick = null;
    for (const b of cands) {
      if (!NS.visibleRect(b)) continue;
      const cls = typeof b.className === "string" ? b.className : "";
      if (closeText.test(clean(NS.describe(b).name, 40)) || closeAttr.test(b.getAttribute("aria-label") || "") || closeAttr.test(cls) || b.hasAttribute("data-dismiss") || b.hasAttribute("data-bs-dismiss")) { pick = b; break; }
    }
    if (pick) {
      const r = await doClick({ id: NS.register(pick) });
      return { ...r, dismissed: !!r.ok };
    }
    keyPress(dlg.el, "Escape");
    await sleep(250);
    return ok(`Không thấy nút đóng trong popup "${dlg.name}"; đã nhấn Escape. Nếu popup còn đó, hãy bấm nút phù hợp trong popup.`, { dismissed: false });
  }

  const HANDLERS = {
    click: doClick, type: doType, select: doSelect, press_key: doPressKey, scroll: doScroll,
    hover: doHover, focus: doFocus, read_text: doRead, wait: doWait, wait_for: doWaitFor, dismiss: doDismiss
  };

  NS.act = async function (a) {
    try {
      const fn = HANDLERS[a && a.type];
      if (!fn) throw new ActionError(`Hành động "${a && a.type}" không được hỗ trợ trong trang. Có thể dùng: ${Object.keys(HANDLERS).join(", ")}.`);
      return await fn(a);
    } catch (e) {
      return { ok: false, message: e instanceof ActionError ? e.message : `Lỗi khi thao tác: ${(e && e.message) || e}`, url: location.href, title: document.title };
    }
  };

  // ---------- Nhận lệnh từ thanh bên ----------
  async function handle(msg) {
    switch (msg.type) {
      case "vvc:ping":
        return { ok: true, version: 2, url: location.href, title: document.title, w: innerWidth, h: innerHeight, top: window.top === window };
      case "vvc:find": {
        const o = msg.opts || {};
        const res = NS.find(o);
        return { ok: true, res, text: NS.formatFind(res, o.text) };
      }
      case "vvc:snapshot": {
        const snapshot = NS.snapshot(msg.opts || {});
        return { ok: true, snapshot, text: NS.formatSnapshot(snapshot) };
      }
      case "vvc:assess":
        return { ok: true, ...NS.assess(msg.action || {}) };
      case "vvc:act":
        return NS.act(msg.action || {});
      case "vvc:overlay": {
        if (!NS.overlay) return { ok: false, message: "Lớp khoanh vùng chưa sẵn sàng." };
        const el = msg.id != null ? NS.getElement(msg.id) : null;
        if (msg.op === "guide") {
          if (!el) return { ok: false, message: `Không tìm thấy phần tử [${msg.id}] để khoanh.` };
          el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
          NS.overlay.guide(el, { id: msg.id, text: msg.text, step: msg.step, total: msg.total });
        } else if (msg.op === "flash") {
          NS.overlay.flash(el, msg.label, msg.ms);
        } else if (msg.op === "banner") {
          NS.overlay.banner(msg.text || null);
        } else if (msg.op === "clear") {
          NS.overlay.clear();
        }
        return { ok: true };
      }
      default:
        return { ok: false, message: `Lệnh không hợp lệ: ${msg.type}` };
    }
  }

  // Chèn lại nhiều lần thì gỡ bộ nhận cũ để một lệnh không bị chạy hai lần
  if (NS.listener) { try { chrome.runtime.onMessage.removeListener(NS.listener); } catch (_) {} }
  NS.listener = (msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("vvc:")) return false;
    handle(msg).then(sendResponse, (e) => sendResponse({ ok: false, message: String((e && e.message) || e) }));
    return true;   // trả lời bất đồng bộ
  };
  chrome.runtime.onMessage.addListener(NS.listener);
})();
