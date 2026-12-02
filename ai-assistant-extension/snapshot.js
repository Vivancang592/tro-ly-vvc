// "Ảnh chụp" trang cho AI: liệt kê các phần tử bấm/nhập đang nhìn thấy, mỗi phần tử có một số id ổn định.
// Nhận biết cả POPUP/hộp thoại (kể cả loại không khai báo ARIA), đọc nội dung popup, vùng cuộn được, iframe,
// và có lệnh tìm phần tử theo chữ trên toàn trang. Được chèn vào trang (mọi khung) bằng chrome.scripting.
(() => {
  const NS = (window.__vvc = window.__vvc || {});

  // ---------- Đăng ký phần tử: id -> phần tử (id giữ nguyên giữa các lần chụp) ----------
  const registry = new Map();   // id -> WeakRef(phần tử)
  const idOf = new WeakMap();   // phần tử -> id
  let nextId = 1;

  function register(el) {
    let id = idOf.get(el);
    if (!id) {
      id = nextId++;
      idOf.set(el, id);
      registry.set(id, new WeakRef(el));
    }
    return id;
  }
  NS.register = register;
  NS.getElement = (id) => {
    const ref = registry.get(Number(id));
    const el = ref && ref.deref();
    return el && el.isConnected ? el : null;
  };
  // Mỗi khung (iframe) dùng một dải id riêng để id không trùng giữa các khung: khung k dùng k*1000+1 ...
  NS.setIdBase = (base) => { if (registry.size === 0 && nextId === 1 && Number.isFinite(base)) nextId = base + 1; };

  // ---------- Chọn phần tử ----------
  const INTERACTIVE = [
    "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary", "area[href]",
    "video[controls]", "audio[controls]",
    "[role=button]", "[role=link]", "[role=checkbox]", "[role=radio]", "[role=tab]", "[role=menuitem]",
    "[role=menuitemcheckbox]", "[role=menuitemradio]", "[role=switch]", "[role=option]", "[role=combobox]",
    "[role=textbox]", "[role=searchbox]", "[role=slider]", "[role=treeitem]", "[role=gridcell]",
    "[contenteditable='']", "[contenteditable=true]", "[onclick]", "[tabindex]:not([tabindex='-1'])",
    "[aria-haspopup]:not([aria-haspopup=false])", "[data-dismiss]", "[data-bs-dismiss]", "[data-toggle]", "[data-bs-toggle]", "[data-action]"
  ].join(",");
  const DIALOG_SEL = "dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]";
  const CLICKABLE_UP = "a[href],button,[role=button],[role=link]";
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK"]);
  const NOT_POINTER = /^(HTML|BODY|PATH|G|CIRCLE|RECT|LINE|POLYLINE|POLYGON|USE|DEFS|TEXT|TSPAN|STOP|CLIPPATH|MASK)$/i;
  const MAX_SCAN = 25000;
  const MAX_POINTER_CHECK = 12000;

  const clean = (s, max = 80) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
  const norm = (s) => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");

  // Duyệt cả cây DOM, kể cả Shadow DOM mở
  function collect(root, out) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (SKIP.has(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    });
    for (let n = walker.nextNode(); n && out.length < MAX_SCAN; n = walker.nextNode()) {
      out.push(n);
      if (n.shadowRoot) collect(n.shadowRoot, out);
    }
    return out;
  }

  function visibleRect(el) {
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    const r = el.getBoundingClientRect();
    return r.width < 2 || r.height < 2 ? null : r;
  }
  NS.visibleRect = visibleRect;

  const inViewport = (r) => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const areaRatio = (r) => Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) / (innerWidth * innerHeight || 1);
  const parentOf = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;

  function composedContains(a, b) {
    for (let n = b; n; n = n.parentNode || n.host) if (n === a) return true;
    return false;
  }
  function hitAt(x, y) {
    let hit = document.elementFromPoint(x, y);
    while (hit && hit.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  }
  // Trả về phần tử đang che điểm giữa của el (hoặc null nếu không bị che)
  function blockerOf(el, r) {
    const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 2);
    const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 2);
    const hit = hitAt(x, y);
    if (!hit) return null;
    for (let n = hit; n; n = n.parentNode || n.host) if (n.id === "vvc-overlay-host") return null;   // lớp khoanh vùng của chính mình
    return composedContains(el, hit) || composedContains(hit, el) ? null : hit;
  }
  NS.blockerOf = blockerOf;

  // Phần tử nằm trong vùng cuộn/ẩn tràn của cha nhưng đang bị cuộn khuất (nhìn thấy theo cửa sổ nhưng không thấy thật)
  function clippedByScroller(el, r) {
    if (getComputedStyle(el).position === "fixed") return false;
    let n = parentOf(el);
    for (let depth = 0; n && n !== document.body && n !== document.documentElement && depth < 14; depth++, n = parentOf(n)) {
      const cs = getComputedStyle(n);
      if (/(auto|scroll|hidden)/.test(cs.overflowY + " " + cs.overflowX)) {
        const pr = n.getBoundingClientRect();
        if (r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1 || r.right <= pr.left + 1 || r.left >= pr.right - 1) return true;
      }
    }
    return false;
  }

  // ---------- Vai trò, tên, gợi ý, trạng thái ----------
  function roleOf(el) {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(" ")[0];
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "iframe") return "iframe";
    if (tag === "input") {
      const t = (el.type || "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(t)) return "button";
      if (t === "checkbox" || t === "radio") return t;
      if (t === "range") return "slider";
      if (t === "search") return "searchbox";
      if (t === "file") return "file";
      if (t === "password") return "password";
      return "textbox";
    }
    if (el.isContentEditable) return "textbox";
    return "clickable";
  }

  function nameOf(el) {
    const aria = el.getAttribute("aria-label");
    if (clean(aria)) return clean(aria);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((i) => (document.getElementById(i) || {}).textContent || "").join(" ");
      if (clean(t)) return clean(t);
    }
    if (el.labels && el.labels.length) {
      const t = Array.from(el.labels).map((l) => l.textContent).join(" ");
      if (clean(t)) return clean(t);
    }
    const tag = el.tagName.toLowerCase();
    if (tag === "input") {
      const t = (el.type || "").toLowerCase();
      if (["button", "submit", "reset"].includes(t) && clean(el.value)) return clean(el.value);
      if (t === "image" && clean(el.alt)) return clean(el.alt);
      return clean(el.placeholder || el.title || el.name);
    }
    if (tag === "select" || tag === "textarea") return clean(el.title || el.placeholder || el.name);
    const inner = clean(el.innerText != null ? el.innerText : el.textContent);
    if (inner) return inner;
    const img = el.querySelector && el.querySelector("img[alt]");
    if (img && clean(img.alt)) return clean(img.alt);
    const svgTitle = el.querySelector && el.querySelector("svg title");
    if (svgTitle && clean(svgTitle.textContent)) return clean(svgTitle.textContent);
    return clean(el.title || el.getAttribute("placeholder") || el.getAttribute("name") || "");
  }

  // Nút chỉ có biểu tượng (không có chữ): gợi ý từ id / class / data-testid để model đoán được công dụng
  function hintOf(el) {
    const parts = [];
    for (const k of ["data-testid", "data-test", "data-cy", "name", "id"]) {
      const v = el.getAttribute && el.getAttribute(k);
      if (v && v.length <= 40) parts.push(v);
    }
    const cls = (typeof el.className === "string" ? el.className : "").split(/\s+/).filter((c) => c && c.length <= 25 && !/\d{4,}/.test(c)).slice(0, 3);
    parts.push(...cls.map((c) => "." + c));
    return clean(parts.join(" "), 60);
  }

  // Ô mật khẩu / thẻ thanh toán / mã một lần: không đọc giá trị, không cho AI nhập
  function isSensitive(el) {
    const t = (el.type || "").toLowerCase();
    const ac = (el.getAttribute && el.getAttribute("autocomplete")) || "";
    return t === "password" || /(^|\s)(cc-|one-time-code|new-password|current-password)/i.test(ac);
  }
  NS.isSensitive = isSensitive;

  NS.describe = (el) => ({ id: idOf.get(el) || null, tag: el.tagName.toLowerCase(), role: roleOf(el), name: nameOf(el) });

  function infoOf(el, id, r, inView, covered, inDialog) {
    const tag = el.tagName.toLowerCase();
    const role = roleOf(el);
    const e = {
      id, role, tag, name: nameOf(el), inViewport: inView,
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }
    };
    if (covered) e.covered = true;
    if (inDialog) e.inDialog = true;
    if (!e.name || (e.name.length < 2 && role === "clickable")) { const h = hintOf(el); if (h) e.hint = h; }
    if (tag === "input" || tag === "textarea") {
      if (isSensitive(el)) e.sensitive = true;
      else if (role === "textbox" || role === "searchbox" || role === "slider") {
        const v = clean(el.value, 60);
        if (v) e.value = v;
      }
      if (role === "checkbox" || role === "radio") e.checked = !!el.checked;
      if (el.placeholder && clean(el.placeholder, 40) !== e.name) e.placeholder = clean(el.placeholder, 40);
    } else if (tag === "select") {
      e.value = clean(el.selectedOptions && el.selectedOptions[0] && el.selectedOptions[0].text, 60);
      e.options = Array.from(el.options).slice(0, 12).map((o) => clean(o.text, 40));
      e.optionCount = el.options.length;
    } else if (el.isContentEditable && role === "textbox") {
      const v = clean(el.textContent, 60);
      if (v) e.value = v;
    }
    const ac = el.getAttribute("aria-checked");
    if (ac != null && e.checked === undefined) e.checked = ac === "true";
    const ax = el.getAttribute("aria-expanded");
    if (ax != null) e.expanded = ax === "true";
    const as = el.getAttribute("aria-selected");
    if (as != null) e.selected = as === "true";
    if (el.disabled || el.getAttribute("aria-disabled") === "true") e.disabled = true;
    if (tag === "a" && el.href) e.href = el.href;
    return e;
  }

  // ---------- Tìm phần tử bấm được ----------
  function candidates(all) {
    const cands = [];
    let pointerChecked = 0;
    for (const el of all) {
      if (el.matches(INTERACTIVE)) { cands.push(el); continue; }
      if (el.tagName === "LABEL" && el.control && !visibleRect(el.control)) { cands.push(el); continue; }   // nhãn của ô chọn bị ẩn
      // Phần tử "bấm được" kiểu web hiện đại: chỉ là div/span/... có con trỏ bàn tay
      if (pointerChecked < MAX_POINTER_CHECK && !NOT_POINTER.test(el.tagName)) {
        const par = parentOf(el);
        if (!par) continue;
        const q = el.getBoundingClientRect();
        if (q.width < 6 || q.height < 6 || q.bottom < -innerHeight || q.top > innerHeight * 2) continue;
        pointerChecked++;
        if (getComputedStyle(el).cursor === "pointer" && getComputedStyle(par).cursor !== "pointer" && !el.closest(CLICKABLE_UP)) cands.push(el);
      }
    }
    return cands;
  }

  // ---------- Popup / hộp thoại ----------
  function findDialog(all) {
    let best = null;
    for (const el of all) {                                   // có khai báo ARIA hoặc <dialog open>
      if (!el.matches(DIALOG_SEL)) continue;
      const r = visibleRect(el);
      if (!r || r.width * r.height < 4000 || areaRatio(r) < 0.02) continue;
      best = { el, r };                                       // phần tử đứng sau trong DOM thường nằm trên cùng
    }
    if (best) return best;
    // Popup tự dựng không có ARIA: lần ngược từ các điểm giữa màn hình tới lớp "nổi" (fixed/absolute, z-index cao)
    let found = null;
    for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.3], [0.5, 0.7], [0.3, 0.5], [0.7, 0.5]]) {
      let n = hitAt(innerWidth * fx, innerHeight * fy);
      for (let depth = 0; n && n !== document.body && n !== document.documentElement && depth < 25; depth++, n = parentOf(n)) {
        const cs = getComputedStyle(n);
        const z = parseInt(cs.zIndex, 10);
        if ((cs.position === "fixed" || cs.position === "absolute") && Number.isFinite(z) && z >= 10) {
          const r = n.getBoundingClientRect();
          const navbar = r.top <= 2 && r.height <= 140 && r.width >= innerWidth * 0.9;
          if (areaRatio(r) >= 0.06 && !navbar && ((n.innerText || "").trim().length > 3 || n.querySelector(INTERACTIVE))) {
            if (!found || z >= found.z) found = { el: n, r, z };
          }
        }
      }
      if (found) break;
    }
    return found;
  }

  function dialogInfo(d) {
    const el = d.el;
    const by = el.getAttribute("aria-labelledby");
    const heading = el.querySelector("h1,h2,h3,[role=heading]");
    const lines = String(el.innerText || "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const name = clean(el.getAttribute("aria-label") || (by && (document.getElementById(by) || {}).textContent) || (heading && heading.textContent) || lines[0] || "không tên", 80);
    const modal = el.getAttribute("aria-modal") === "true" || areaRatio(d.r) >= 0.45;
    return { el, name, modal, role: el.getAttribute("role") || (el.tagName === "DIALOG" ? "dialog" : "popup"), text: lines.join(" | ").slice(0, 1500) };
  }
  NS.activeDialog = () => { const d = findDialog(collect(document, [])); return d ? dialogInfo(d) : null; };

  function findScrollables(all, dlgEl) {
    const out = [];
    for (const el of all) {
      if (el === document.documentElement || el === document.body) continue;
      if (el.scrollHeight <= el.clientHeight + 30 || el.clientHeight < 80) continue;
      if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
      const r = visibleRect(el);
      if (!r || !inViewport(r)) continue;
      out.push({ el, r, down: Math.round(el.scrollHeight - el.clientHeight - el.scrollTop), up: Math.round(el.scrollTop), inDialog: !!(dlgEl && composedContains(dlgEl, el)) });
    }
    out.sort((a, b) => (b.inDialog - a.inDialog) || (b.r.width * b.r.height - a.r.width * a.r.height));
    return out.slice(0, 6).map((s) => ({ id: register(s.el), name: clean(s.el.getAttribute("aria-label") || hintOf(s.el) || s.el.tagName.toLowerCase(), 50), down: s.down, up: s.up, inDialog: s.inDialog }));
  }

  // ---------- Chụp ----------
  NS.snapshot = function (opts = {}) {
    const { scope = "viewport", maxElements = 150, includeText = true, idBase } = opts;
    if (idBase != null) NS.setIdBase(Number(idBase));
    const all = collect(document, []);
    const dRaw = findDialog(all);
    const dlg = dRaw ? dialogInfo(dRaw) : null;

    let offscreen = 0, covered = 0, hiddenBehind = 0;
    const found = [];
    for (const el of candidates(all)) {
      const r = visibleRect(el);
      if (!r) continue;
      const inDlg = !!(dlg && composedContains(dlg.el, el));
      if (dlg && dlg.modal && !inDlg) { if (inViewport(r)) hiddenBehind++; continue; }   // popup chặn: phần tử phía sau không bấm được
      const inView = inViewport(r) && !clippedByScroller(el, r);
      if (!inView) { offscreen++; if (scope === "viewport") continue; }
      let isCovered = false;
      if (inView && blockerOf(el, r)) { isCovered = true; covered++; }
      found.push({ el, r, inView, isCovered, inDlg });
    }

    const reading = (a, b) => Math.round(a.r.top / 12) - Math.round(b.r.top / 12) || a.r.left - b.r.left;
    const dlgList = found.filter((f) => f.inDlg).sort(reading).slice(0, 120);
    const mainAll = found.filter((f) => !f.inDlg).sort(reading);
    const mainList = mainAll.slice(0, maxElements);
    const elements = [...dlgList, ...mainList].map((f) => infoOf(f.el, register(f.el), f.r, f.inView, f.isCovered, f.inDlg));

    const iframes = all.filter((el) => el.tagName === "IFRAME").map((el) => ({ el, r: visibleRect(el) })).filter((x) => x.r && inViewport(x.r)).slice(0, 6)
      .map((x) => { let host = "nội tuyến"; try { host = new URL(x.el.src).host || host; } catch (_) {} return { host, w: Math.round(x.r.width), h: Math.round(x.r.height) }; });
    const headings = Array.from(document.querySelectorAll("h1,h2,h3")).filter((h) => visibleRect(h)).slice(0, 8).map((h) => clean(h.textContent, 80)).filter(Boolean);

    const vh = innerHeight;
    return {
      url: location.href,
      title: document.title,
      scroll: { y: Math.round(scrollY), max: Math.max(0, Math.round(document.documentElement.scrollHeight - vh)), vw: innerWidth, vh },
      dialog: dlg ? { name: dlg.name, role: dlg.role, modal: dlg.modal, text: dlg.text } : null,
      elements, truncated: Math.max(0, mainAll.length - mainList.length), offscreen, covered, hiddenBehind,
      scrollables: findScrollables(all, dlg && dlg.el), iframes, headings,
      text: includeText && !(dlg && dlg.modal) ? clean(document.body && document.body.innerText, 1200) : ""
    };
  };

  // ---------- Tìm theo chữ trên TOÀN trang (kể cả phần ngoài màn hình) ----------
  NS.find = function ({ text = "", role = "", max = 12, idBase } = {}) {
    const q = norm(text);
    if (!q) return { total: 0, elements: [] };
    if (idBase != null) NS.setIdBase(Number(idBase));
    const all = collect(document, []);
    const hits = new Map();
    const add = (el) => { if (!hits.has(el)) { const r = visibleRect(el); if (r) hits.set(el, r); } };
    for (const el of candidates(all)) {
      const hay = norm([nameOf(el), el.getAttribute("title"), el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.type === "submit" || el.type === "button" ? el.value : "", hintOf(el)].join(" "));
      if (hay.includes(q) && (!role || roleOf(el) === role)) add(el);
    }
    if (hits.size < max) {                                    // chữ nằm trong phần tử thường: lấy tổ tiên bấm được (nếu có)
      for (const el of all) {
        if (el.children.length || !norm(el.textContent).includes(q)) continue;
        add(el.closest(INTERACTIVE) || el.closest(CLICKABLE_UP) || el);
        if (hits.size >= max * 3) break;
      }
    }
    const list = Array.from(hits.entries()).map(([el, r]) => {
      const inView = inViewport(r) && !clippedByScroller(el, r);
      return { el, r, inView, covered: inView && !!blockerOf(el, r) };
    }).sort((a, b) => (b.inView - a.inView) || (a.covered - b.covered));
    return { total: list.length, elements: list.slice(0, max).map((f) => infoOf(f.el, register(f.el), f.r, f.inView, f.covered, false)) };
  };

  // ---------- Chuyển ảnh chụp thành văn bản gọn cho model ----------
  function shortHref(href) {
    try {
      const u = new URL(href);
      const s = (u.origin === location.origin ? "" : u.host) + u.pathname + u.search;
      return s.length > 70 ? s.slice(0, 67) + "…" : s;
    } catch (_) { return clean(href, 70); }
  }

  function fmtElement(e) {
    const parts = [`[${e.id}] ${e.role}`];
    if (e.name) parts.push(`"${e.name}"`);
    else if (e.hint) parts.push(`(không có chữ; gợi ý: ${e.hint})`);
    if (e.value !== undefined) parts.push(e.tag === "select" ? `đang chọn="${e.value}"` : `giá trị="${e.value}"`);
    if (e.options) parts.push(`lựa chọn=[${e.options.map((o) => `"${o}"`).join(", ")}${e.optionCount > e.options.length ? ", …" : ""}]`);
    if (e.placeholder) parts.push(`gợi ý="${e.placeholder}"`);
    if (e.checked !== undefined) parts.push(e.checked ? "đã chọn" : "chưa chọn");
    if (e.expanded !== undefined) parts.push(e.expanded ? "đang mở" : "đang đóng");
    if (e.selected) parts.push("đang được chọn");
    if (e.disabled) parts.push("bị vô hiệu");
    if (e.sensitive) parts.push("(ô nhạy cảm: AI không được nhập)");
    if (e.href) parts.push(`→ ${shortHref(e.href)}`);
    if (e.covered) parts.push("(đang bị phần khác che)");
    if (!e.inViewport) parts.push("(ngoài màn hình; bấm sẽ tự cuộn tới)");
    return parts.join(" ");
  }
  NS.fmtElement = fmtElement;

  NS.formatSnapshot = function (s) {
    const lines = [];
    lines.push(`Trang: ${s.title || "(không tiêu đề)"} — ${s.url}`);
    lines.push(`Cuộn: ${s.scroll.y}/${s.scroll.max}px, màn hình ${s.scroll.vw}x${s.scroll.vh}` + (s.offscreen ? `, còn ${s.offscreen} phần tử ngoài màn hình (cuộn hoặc dùng find để tìm)` : ""));
    if (s.dialog) {
      lines.push(`[POPUP ĐANG MỞ] "${s.dialog.name}" (${s.dialog.role}${s.dialog.modal ? ", chặn thao tác phần phía sau" : ""})`);
      lines.push(`Nội dung popup: ${s.dialog.text || "(trống)"}`);
      if (s.dialog.modal && s.hiddenBehind) lines.push(`(Có ${s.hiddenBehind} phần tử trang phía sau popup, chưa bấm được cho tới khi xử lý popup.)`);
    }
    if (s.headings.length && !(s.dialog && s.dialog.modal)) lines.push("Tiêu đề trên trang: " + s.headings.map((h) => `"${h}"`).join(" | "));
    const inDlg = s.elements.filter((e) => e.inDialog), main = s.elements.filter((e) => !e.inDialog);
    if (inDlg.length) { lines.push("Phần tử TRONG popup (số trong [ ] là id dùng cho hành động):"); for (const e of inDlg) lines.push(fmtElement(e)); }
    if (!(s.dialog && s.dialog.modal)) {
      lines.push(inDlg.length ? "Phần tử trên trang chính:" : "Phần tử tương tác (số trong [ ] là id dùng cho hành động):");
      if (!main.length) lines.push("(không thấy phần tử tương tác nào trong màn hình)");
      for (const e of main) lines.push(fmtElement(e));
      if (s.truncated) lines.push(`... còn ${s.truncated} phần tử khác bị lược bớt (dùng find để tìm theo chữ)`);
    }
    if (s.scrollables && s.scrollables.length) {
      lines.push("Vùng cuộn được (dùng scroll với id): " + s.scrollables.map((v) => `[${v.id}] ${v.name}${v.inDialog ? " (trong popup)" : ""} (còn ${v.down}px phía dưới${v.up ? `, ${v.up}px phía trên` : ""})`).join("; "));
    }
    if (s.iframes && s.iframes.length) lines.push("Có khung nhúng (iframe): " + s.iframes.map((f) => `${f.host} ${f.w}x${f.h}`).join("; ") + " (nội dung của chúng được liệt kê riêng bên dưới nếu đọc được)");
    if (s.text) lines.push("Văn bản nhìn thấy (rút gọn): " + s.text);
    return lines.join("\n");
  };

  NS.formatFind = function (res, text) {
    if (!res.total) return `Tìm "${text}": không thấy phần tử nào khớp. Thử từ khóa ngắn hơn, đổi cách viết, hoặc cuộn trang rồi tìm lại.`;
    return `Tìm "${text}": ${res.total} kết quả` + (res.total > res.elements.length ? ` (hiện ${res.elements.length})` : "") + ":\n" + res.elements.map(fmtElement).join("\n");
  };
})();
