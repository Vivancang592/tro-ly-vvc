// Lớp khoanh vùng trên trang: nháy khung quanh phần tử AI sắp thao tác, hướng dẫn từng bước cho người dùng,
// và thanh báo "đang thao tác" có nút Dừng. Dùng Shadow DOM nên không ảnh hưởng và không bị CSS của trang làm hỏng.
(() => {
  const NS = (window.__vvc = window.__vvc || {});

  // Chèn lại (sau khi tải lại extension) thì dọn bản cũ
  if (NS.overlay && NS.overlay.destroy) { try { NS.overlay.destroy(); } catch (_) {} }
  const stale = document.getElementById("vvc-overlay-host");
  if (stale) stale.remove();

  const host = document.createElement("div");
  host.id = "vvc-overlay-host";
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      [hidden] { display: none !important; }
      .box {
        position: fixed; border: 3px solid #f59e0b; border-radius: 8px; pointer-events: none;
        box-shadow: 0 0 0 3px rgba(245, 158, 11, .35);
      }
      .box.pulse { animation: pulse 1.2s ease-in-out infinite; }
      @keyframes pulse { 0%, 100% { box-shadow: 0 0 0 3px rgba(245, 158, 11, .35); } 50% { box-shadow: 0 0 0 10px rgba(245, 158, 11, .10); } }
      @media (prefers-reduced-motion: reduce) { .box.pulse { animation: none; } }
      .label {
        position: absolute; left: -3px; top: -4px; transform: translateY(-100%); white-space: nowrap;
        background: #f59e0b; color: #1c1400; font: 700 12px/1 system-ui, "Segoe UI", Arial, sans-serif;
        padding: 4px 7px; border-radius: 6px 6px 6px 0;
      }
      .tip {
        position: fixed; width: 280px; max-width: calc(100vw - 16px); padding: 10px 12px; border-radius: 10px;
        background: #1c2321; color: #fff; font: 13px/1.45 system-ui, "Segoe UI", Arial, sans-serif;
        box-shadow: 0 8px 24px rgba(0, 0, 0, .35); pointer-events: auto;
      }
      .tip .step { color: #fbbf24; font-weight: 700; font-size: 12px; margin-bottom: 2px; }
      .tip .note { color: #9ca3af; font-size: 12px; margin-top: 4px; }
      .tip .row { display: flex; gap: 6px; margin-top: 8px; }
      .tip button {
        font: inherit; font-size: 12px; cursor: pointer; padding: 3px 9px; border-radius: 6px;
        border: 1px solid #4b5563; background: transparent; color: #e5e7eb;
      }
      .tip button:hover { background: #374151; }
      .banner {
        position: fixed; top: 10px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 10px;
        padding: 6px 8px 6px 14px; border-radius: 999px; background: #0f766e; color: #fff; pointer-events: auto;
        font: 600 13px/1.2 system-ui, "Segoe UI", Arial, sans-serif; box-shadow: 0 6px 20px rgba(0, 0, 0, .3);
      }
      .banner .dot { width: 8px; height: 8px; border-radius: 50%; background: #fbbf24; animation: pulse2 1s ease-in-out infinite; }
      @keyframes pulse2 { 50% { opacity: .3; } }
      @media (prefers-reduced-motion: reduce) { .banner .dot { animation: none; } }
      .banner button { font: inherit; font-size: 12px; cursor: pointer; padding: 4px 12px; border-radius: 999px; border: 0; background: #fff; color: #0f766e; font-weight: 700; }
    </style>
    <div class="box" id="box" hidden><span class="label" id="label"></span></div>
    <div class="tip" id="tip" role="status" hidden></div>
    <div class="banner" id="banner" hidden><span class="dot"></span><span id="bannerText"></span><button id="bannerStop">Dừng</button></div>`;
  document.documentElement.appendChild(host);

  const $ = (id) => shadow.getElementById(id);
  const box = $("box"), label = $("label"), tip = $("tip"), banner = $("banner");

  const send = (msg) => { try { Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => {}); } catch (_) {} };

  let target = null;       // phần tử đang khoanh
  let mode = null;         // "flash" | "guide"
  let raf = 0;
  let flashTimer = 0;
  let guide = null;        // { id, step, total, text, onClick, onKey }

  function placeTip(r, onscreen) {
    if (tip.hidden) return;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    if (!onscreen) {   // phần tử nằm ngoài màn hình: ghim hộp chú thích ở đáy
      tip.style.left = Math.max(8, (innerWidth - tw) / 2) + "px";
      tip.style.top = Math.max(8, innerHeight - th - 16) + "px";
      return;
    }
    let top = r.bottom + 12;
    if (top + th > innerHeight - 8) top = r.top - th - 12;
    tip.style.top = Math.max(8, top) + "px";
    tip.style.left = Math.min(Math.max(8, r.left), Math.max(8, innerWidth - tw - 8)) + "px";
  }

  function frame() {
    raf = 0;
    if (!target) return;
    if (!target.isConnected) { clear(); return; }
    const r = target.getBoundingClientRect();
    const onscreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    box.hidden = !onscreen;
    if (onscreen) {
      Object.assign(box.style, { left: r.left - 4 + "px", top: r.top - 4 + "px", width: r.width + 8 + "px", height: r.height + 8 + "px" });
    }
    placeTip(r, onscreen);
    raf = requestAnimationFrame(frame);
  }

  function track(el) {
    target = el;
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function clear() {
    clearTimeout(flashTimer);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (guide) {
      try { if (target) target.removeEventListener("click", guide.onClick, true); } catch (_) {}
      window.removeEventListener("keydown", guide.onKey, true);
      guide = null;
    }
    target = null;
    mode = null;
    box.hidden = true;
    tip.hidden = true;
  }

  // Nháy khung ngắn quanh phần tử AI sắp thao tác
  function flash(el, text, ms = 900) {
    if (!el || mode === "guide") return;
    clearTimeout(flashTimer);
    mode = "flash";
    label.textContent = text || "";
    label.hidden = !text;
    box.classList.remove("pulse");
    tip.hidden = true;
    box.hidden = false;
    track(el);
    flashTimer = setTimeout(() => { if (mode === "flash") clear(); }, ms);
  }

  // Hướng dẫn: khoanh phần tử + chú thích, chờ người dùng tự bấm vào phần tử đó
  function startGuide(el, { id = null, text = "", step = null, total = null } = {}) {
    if (!el) return;
    clear();
    mode = "guide";
    const stepText = step ? `Bước ${step}${total ? "/" + total : ""}` : "Hướng dẫn";
    label.textContent = step ? `${step}` : "";
    label.hidden = !step;
    box.classList.add("pulse");

    tip.innerHTML = "";
    const s = document.createElement("div"); s.className = "step"; s.textContent = stepText;
    const t = document.createElement("div"); t.textContent = text;
    const n = document.createElement("div"); n.className = "note"; n.textContent = "Bấm vào phần được khoanh vàng để sang bước tiếp.";
    const row = document.createElement("div"); row.className = "row";
    const skip = document.createElement("button"); skip.type = "button"; skip.textContent = "Bỏ qua bước";
    const exit = document.createElement("button"); exit.type = "button"; exit.textContent = "Thoát hướng dẫn";
    row.append(skip, exit);
    tip.append(s, t, n, row);
    tip.hidden = false;

    const onClick = () => { send({ type: "vvc:guide-done", id, step }); setTimeout(clear, 0); };   // không chặn cú bấm thật
    const onKey = (e) => { if (e.key === "Escape") { send({ type: "vvc:guide-exit" }); clear(); } };
    skip.addEventListener("click", () => { send({ type: "vvc:guide-skip", id, step }); clear(); });
    exit.addEventListener("click", () => { send({ type: "vvc:guide-exit" }); clear(); });
    el.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
    guide = { id, step, onClick, onKey };

    track(el);
  }

  function setBanner(text) {
    if (!text) { banner.hidden = true; return; }
    $("bannerText").textContent = text;
    banner.hidden = false;
  }
  $("bannerStop").addEventListener("click", () => send({ type: "vvc:stop" }));

  function destroy() { clear(); host.remove(); }

  NS.overlay = { flash, guide: startGuide, banner: setBanner, clear, destroy };
})();
