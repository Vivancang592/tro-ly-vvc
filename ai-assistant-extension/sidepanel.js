// Giao diện chat Trợ Lý Vvc trong thanh bên.
// Hợp đồng với Bridge (làm ở Bước 2):
//   GET  /models -> { "models": [ { "id": "ollama:qwen3.5:9b", "label": "qwen3.5:9b", "provider": "ollama", "provider_label"?: "Ollama · chạy cục bộ", "group": "local" | "cloud" } ] }
//                   (giao diện nhóm model theo "provider"; nếu thiếu thì đoán từ tiền tố của id)
//   POST /chat   -> body { model, messages, options:{webSearch,browserControl} }
//                   messages[i] = { role, content, attachments?: [ { name, mime, kind:"text", text } | { name, mime, kind:"image", base64 } | { name, kind:"image_url", url } | { name, mime, kind:"binary", base64 } | { name, kind:"omitted" } ] }
//                   trả về luồng văn bản thuần (chunked) là nội dung câu trả lời.

const BRIDGE = "http://127.0.0.1:8787";
// Trang "Danh sách bài viết" do Bridge phục vụ (SQLite, không cần XAMPP/MySQL).
const POSTS_URL = "http://127.0.0.1:8787/ui/?view=posts";
const MAX_FILE_MB = 10;
const MAX_IMAGE_MB = 5;
const TEXT_EXT = ["txt", "md", "csv", "json"];
const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
const isImageAttachment = (a) => a && (a.kind === "image" || a.kind === "image_url");

const ICON_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';

const state = {
  models: [],
  model: "",
  messages: [],        // lịch sử gửi cho model
  attachments: [],     // file đang chờ gửi
  skills: [],          // skill lấy từ Bridge
  activeSkill: "",     // skill đang dùng trong cuộc trò chuyện này
  lastSource: "",      // tên file lịch chủ đề gửi gần nhất (ghi vào lô bài khi lưu)
  busy: false,
  ctrl: null,
  opts: { webSearch: true, browserControl: false, guideOnly: false }
};

const $ = (id) => document.getElementById(id);
const el = {
  ttsBtn: $("ttsBtn"), newChat: $("newChat"), menuBtn: $("menuBtn"), menu: $("menu"),
  miPosts: $("miPosts"), miReconnect: $("miReconnect"), miCheck: $("miCheck"), miSearch: $("miSearch"), miBrowser: $("miBrowser"), miGuideOnly: $("miGuideOnly"),
  empty: $("empty"), slash: $("slash"), skillBadge: $("skillBadge"),
  banner: $("banner"), bannerText: $("bannerText"), bannerBtn: $("bannerBtn"),
  msgs: $("msgs"), dock: $("dock"), attachRow: $("attachRow"), attachBtn: $("attachBtn"), fileInput: $("fileInput"),
  input: $("input"), send: $("send"),
  dot: $("dot")
};

const store = {
  get: (keys) => chrome.storage.local.get(keys).catch(() => ({})),
  set: (obj) => chrome.storage.local.set(obj).catch(() => {})
};

// Ô chọn tệp nhận thêm ảnh (HTML cũ chỉ lọc file văn bản)
el.fileInput.accept = ".txt,.md,.csv,.json,.xlsx,.xls,.docx,.pdf,.png,.jpg,.jpeg,.webp,.gif";
el.attachBtn.title = "Đính kèm file chủ đề, lịch đăng bài hoặc ảnh";
el.attachBtn.setAttribute("aria-label", el.attachBtn.title);

// ---------- Hiển thị ----------
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Markdown rút gọn, luôn escape HTML trước nên an toàn: ```code```, `code`, **đậm**, xuống dòng
function renderMarkdown(src) {
  return src.split("```").map((part, i) => {
    if (i % 2 === 1) return "<pre><code>" + esc(part.replace(/^[^\n]*\n/, "")) + "</code></pre>";
    return esc(part.replace(/\n{3,}/g, "\n\n"))
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .split(/(<code>[\s\S]*?<\/code>)/)
      .map((seg, k) => (k % 2 === 1 ? seg : seg
        .replace(/^#{1,6}[ \t]+(.+)$/gm, "<strong>$1</strong>")
        .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/\n/g, "<br>")))
      .join("");
  }).join("");
}

function scrollDown() { el.msgs.scrollTop = el.msgs.scrollHeight; }

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = "msg " + role;
  if (role === "assistant") div.innerHTML = renderMarkdown(text); else div.textContent = text;
  el.msgs.appendChild(div);
  scrollDown();
  return div;
}

function addUserBubble(text, attachments, mi) {
  const div = document.createElement("div");
  div.className = "msg user";
  if (mi != null) div.dataset.mi = String(mi);
  if (text) {
    const t = document.createElement("div");
    t.className = "text";
    t.textContent = text;
    div.appendChild(t);
  }
  if (attachments.length) {
    const f = document.createElement("div");
    f.className = "files";
    for (const a of attachments) {
      const s = document.createElement("span");
      if (a.kind === "image" && a.base64 && a.mime) {
        const img = document.createElement("img");
        img.src = `data:${a.mime};base64,${a.base64}`;
        img.alt = "";
        s.appendChild(img);
      }
      s.appendChild(document.createTextNode((isImageAttachment(a) ? "🖼 " : "📎 ") + a.name));
      f.appendChild(s);
    }
    div.appendChild(f);
  }
  if (mi != null) {
    const bar = document.createElement("div");
    bar.className = "meta";
    const again = document.createElement("button");
    again.type = "button";
    again.textContent = "↻ Gửi lại";
    again.title = "Gửi lại tin nhắn này để model trả lời lại";
    again.setAttribute("aria-label", again.title);
    again.addEventListener("click", () => retryUser(div));
    bar.appendChild(again);
    div.appendChild(bar);
  }
  el.msgs.appendChild(div);
  scrollDown();
}

// ---------- Thanh công cụ dưới câu trả lời: model, sao chép, đọc to, tải lại ----------
function modelDisplay(id) {
  const m = state.models.find((x) => x.id === id);
  if (!m) return String(id || "model không rõ");
  const p = providerOf(m);
  return `${providerTitle(p, m)} · ${modelName(m, p)}`;
}

async function copyAnswer(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (_) { /* trình duyệt chặn */ }
    ta.remove();
  }
  btn.textContent = "✓";
  btn.title = "Đã sao chép";
  setTimeout(() => { btn.textContent = "⧉"; btn.title = "Sao chép câu trả lời"; }, 1200);
}

function addMeta(bubble, text, modelId) {
  if (!bubble || !text || bubble.querySelector(".meta")) return;
  const bar = document.createElement("div");
  bar.className = "meta";
  const name = document.createElement("span");
  name.className = "model";
  name.textContent = modelDisplay(modelId);
  name.title = modelId || "";
  const copy = document.createElement("button");
  copy.type = "button"; copy.textContent = "⧉"; copy.title = "Sao chép câu trả lời";
  copy.setAttribute("aria-label", copy.title);
  copy.addEventListener("click", () => copyAnswer(text, copy));
  const read = document.createElement("button");
  read.type = "button"; read.textContent = "🔊"; read.title = "Đọc to câu trả lời";
  read.setAttribute("aria-label", read.title);
  read.dataset.read = "1";
  read.addEventListener("click", () => {
    if (read.dataset.reading === "1") { stopSpeaking(); return; }   // nhấn lần hai: tắt đọc
    if (speak(text, () => setReadState(read, false))) setReadState(read, true);
  });
  bar.append(name, copy, read);
  bubble.appendChild(bar);
}

let bannerAction = null;
function showBanner(text, { error = false, label = "", action = null } = {}) {
  el.bannerText.textContent = text;
  el.banner.classList.toggle("error", error);
  el.bannerBtn.hidden = !label;
  el.bannerBtn.textContent = label;
  bannerAction = action;
  el.banner.hidden = false;
}
function hideBanner() { el.banner.hidden = true; bannerAction = null; }
el.bannerBtn.addEventListener("click", () => bannerAction && bannerAction());

function setBusy(busy) {
  state.busy = busy;
  el.send.innerHTML = busy ? ICON_STOP : ICON_SEND;
  el.send.title = busy ? "Dừng" : "Gửi (Enter)";
  el.send.setAttribute("aria-label", busy ? "Dừng" : "Gửi");
  for (const btn of el.msgs.querySelectorAll(".msg.user .meta button")) btn.disabled = busy;
}

function autoGrow() {
  el.input.style.height = "auto";
  el.input.style.height = Math.min(el.input.scrollHeight, 140) + "px";
}

function welcome() {
  el.msgs.innerHTML = "";
  el.msgs.appendChild(el.empty);          // màn hình trống với chọn nhanh ở giữa
  state.messages = [];
  state.attachments = [];
  setActiveSkill("");
  renderAttachments();
}

// ---------- Đọc to tin nhắn (Web Speech API) ----------
const tts = { on: false, voiceURI: "" };   // voiceURI rỗng = tự động (ưu tiên tiếng Việt)
let speakSeq = 0;                          // tăng mỗi lần đọc/ngắt để bỏ qua sự kiện kết thúc cũ

function resolveVoice() {
  const voices = speechSynthesis.getVoices();
  if (tts.voiceURI) {
    const chosen = voices.find((v) => v.voiceURI === tts.voiceURI);
    if (chosen) return chosen;
  }
  return voices.find((v) => /^vi/i.test(v.lang)) || null;
}

function cleanForSpeech(text) {
  return text
    .replace(/```[\s\S]*?```/g, " (đoạn mã) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/https?:\/\/\S+/g, " đường dẫn ")
    .replace(/[#*_>]/g, "");
}

function setReadState(btn, on) {
  if (!btn) return;
  btn.dataset.reading = on ? "1" : "";
  btn.textContent = on ? "⏹" : "🔊";
  btn.title = on ? "Dừng đọc" : "Đọc to câu trả lời";
  btn.setAttribute("aria-label", btn.title);
}

function stopSpeaking() {
  speakSeq++;
  speechSynthesis.cancel();
  for (const btn of document.querySelectorAll(".msg .meta button[data-read]")) setReadState(btn, false);
}

function speak(text, onEnd) {
  stopSpeaking();
  const seq = ++speakSeq;
  const sentences = cleanForSpeech(text).match(/[^.!?\n]+[.!?]*\s*/g) || [];
  // Gộp câu thành đoạn ≤ 180 ký tự để tránh lỗi trình duyệt tự dừng khi đọc đoạn quá dài
  const chunks = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > 180 && cur) { chunks.push(cur); cur = s; } else cur += s;
  }
  if (cur.trim()) chunks.push(cur);
  if (!chunks.length) { if (onEnd) onEnd(); return false; }
  chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c.trim());
    const voice = resolveVoice();
    u.lang = voice ? voice.lang : "vi-VN";
    if (voice) u.voice = voice;
    if (i === chunks.length - 1 && onEnd) {
      const done = () => { if (seq === speakSeq) onEnd(); };   // bị ngắt thì không bật lại nút
      u.onend = done;
      u.onerror = done;
    }
    speechSynthesis.speak(u);
  });
  return true;
}

function renderTts() {
  el.ttsBtn.setAttribute("aria-pressed", String(tts.on));
  el.ttsBtn.title = "Tự động đọc tin nhắn: " + (tts.on ? "Bật" : "Tắt");
}

el.ttsBtn.addEventListener("click", () => {
  tts.on = !tts.on;
  renderTts();
  store.set({ tts: tts.on });
  if (!tts.on) { stopSpeaking(); return; }
  const voices = speechSynthesis.getVoices();
  if (voices.length && !voices.some((v) => /^vi/i.test(v.lang))) {
    showBanner("Máy chưa có giọng tiếng Việt. Hãy cài giọng Việt trong cài đặt hệ điều hành, hoặc chọn giọng khác ở ô bên trái dưới khung nhập.", { label: "Đã hiểu", action: hideBanner });
  }
});

// ---------- Ô chọn có tìm kiếm (giọng đọc và model) ----------
const combos = [];
function closeAllCombos() { combos.forEach((c) => c.close(false)); }
document.addEventListener("click", (e) => combos.forEach((c) => { if (!c.contains(e.target)) c.close(false); }));

// Bỏ dấu + chữ thường: gõ "viet" vẫn tìm ra "Việt Nam"
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");

// Kiểu khớp: model khớp theo chuỗi con; giọng đọc khớp theo đầu từ để "us" không dính "russian"
const matchSubstring = (k, t) => k.includes(t);
const matchTokenPrefix = (k, t) => k.split(/[^a-z0-9]+/).some((w) => w.startsWith(t)) || (t.length >= 4 && k.includes(t));

function createCombo({ root, name, getGroups, getValue, getLabel, onSelect, emptyText, match = matchSubstring }) {
  const btn = root.querySelector(".combo-btn");
  const pop = root.querySelector(".combo-pop");
  const search = root.querySelector(".combo-search");
  const list = root.querySelector(".combo-list");
  const labelEl = root.querySelector(".combo-label");
  let options = [];
  let active = -1;

  function setActive(i) {
    if (options[active]) options[active].el.classList.remove("active");
    active = i;
    const o = options[i];
    if (!o) { search.removeAttribute("aria-activedescendant"); return; }
    o.el.classList.add("active");
    search.setAttribute("aria-activedescendant", o.el.id);
    o.el.scrollIntoView({ block: "nearest" });
  }

  function render() {
    const terms = norm(search.value).split(/\s+/).filter(Boolean);
    const current = getValue();
    list.innerHTML = "";
    options = [];
    for (const g of getGroups()) {
      const items = g.items.filter((it) => {
        const k = norm(it.keywords || it.label);
        return terms.every((t) => match(k, t));
      });
      if (!items.length) continue;
      const head = document.createElement("div");
      head.className = "combo-group";
      head.setAttribute("role", "presentation");
      head.textContent = g.title;
      const count = document.createElement("span");
      count.textContent = items.length;
      head.appendChild(count);
      list.appendChild(head);
      for (const it of items) {
        const o = document.createElement("div");
        o.className = "combo-opt";
        o.setAttribute("role", "option");
        o.id = `${root.id}-opt-${options.length}`;
        o.setAttribute("aria-selected", String(it.value === current));
        const nm = document.createElement("span");
        nm.className = "name";
        nm.textContent = it.label;
        o.appendChild(nm);
        if (it.sub) {
          const sb = document.createElement("span");
          sb.className = "sub";
          sb.textContent = it.sub;
          o.appendChild(sb);
        }
        o.addEventListener("click", () => choose(it.value));
        list.appendChild(o);
        options.push({ el: o, value: it.value });
      }
    }
    if (!options.length) {
      const e = document.createElement("div");
      e.className = "combo-empty";
      e.textContent = emptyText;
      list.appendChild(e);
    }
    const sel = options.findIndex((o) => o.value === current);
    setActive(!options.length ? -1 : terms.length ? 0 : Math.max(sel, 0));
  }

  function open() {
    if (btn.disabled) return;
    closeAllCombos();
    setMenu(false);
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    search.value = "";
    render();
    search.focus();
  }

  function close(focusBtn) {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (focusBtn) btn.focus();
  }

  function choose(value) {
    onSelect(value);
    refresh();
    close(true);
  }

  function refresh() {
    const text = getLabel();
    labelEl.textContent = text;
    btn.title = `${name}: ${text}`;
    btn.setAttribute("aria-label", `${name}: ${text}`);
  }

  btn.addEventListener("click", () => (pop.hidden ? open() : close(true)));
  search.addEventListener("input", render);
  search.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!options.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + options.length) % options.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (options[active]) choose(options[active].value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    }
  });

  const api = {
    close, refresh,
    contains: (n) => root.contains(n),
    rerender: () => { if (!pop.hidden) render(); },
    setDisabled: (d) => { btn.disabled = d; }
  };
  combos.push(api);
  refresh();
  return api;
}

// ----- Giọng đọc: nhóm theo ngôn ngữ / quốc gia, tìm theo tên hoặc mã quốc gia -----
const dn = (type, loc) => { try { return new Intl.DisplayNames([loc], { type }); } catch (_) { return null; } };
const dnLang = { vi: dn("language", "vi"), en: dn("language", "en") };
const dnRegion = { vi: dn("region", "vi"), en: dn("region", "en") };
const nameOf = (d, code) => { try { return (d && code && d.of(code)) || ""; } catch (_) { return ""; } };

function langInfo(lang) {
  const parts = String(lang || "").replace("_", "-").split("-");
  const language = parts[0].toLowerCase();
  const region = (parts.slice(1).find((p) => /^[A-Za-z]{2}$/.test(p)) || "").toUpperCase();
  const langVi = nameOf(dnLang.vi, language);
  const regionVi = nameOf(dnRegion.vi, region);
  const title = (langVi || language || "Khác") + (regionVi ? ` — ${regionVi}` : region ? ` — ${region}` : "");
  const extra = [language, region, langVi, nameOf(dnLang.en, language), regionVi, nameOf(dnRegion.en, region)].join(" ");
  return { title, extra };
}

function voiceGroups() {
  const auto = { key: "auto", title: "Tự động", items: [{ value: "", label: "Tự động (ưu tiên tiếng Việt)", sub: "", keywords: "tu dong auto mac dinh default" }] };
  const byLang = new Map();
  for (const v of speechSynthesis.getVoices()) {
    const key = v.lang || "";
    if (!byLang.has(key)) byLang.set(key, { key, ...langInfo(key), items: [] });
    const g = byLang.get(key);
    g.items.push({
      value: v.voiceURI,
      label: v.name,
      sub: `${v.lang} · ${v.localService ? "cục bộ" : "trực tuyến"}`,
      keywords: `${v.name} ${v.lang} ${g.extra} ${v.localService ? "cuc bo local" : "truc tuyen online"}`
    });
  }
  const rank = (g) => (/^vi/i.test(g.key) ? 0 : /^en/i.test(g.key) ? 1 : 2);
  const rest = [...byLang.values()].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, "vi"));
  for (const g of rest) g.items.sort((a, b) => a.label.localeCompare(b.label));
  return [auto, ...rest];
}

function voiceLabel() {
  if (!tts.voiceURI) return "Tự động";
  const v = speechSynthesis.getVoices().find((x) => x.voiceURI === tts.voiceURI);
  return v ? v.name.replace(/^Microsoft\s+/i, "").replace(/\s+-\s+.*$/, "") : "Tự động";
}

function previewVoice() {
  stopSpeaking();
  const voice = resolveVoice();
  const lang = voice ? voice.lang : "vi-VN";
  const u = new SpeechSynthesisUtterance(/^vi/i.test(lang) ? "Xin chào, tôi là Trợ Lý Vvc." : "Hello, I am your assistant.");
  u.lang = lang;
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}

const voiceCombo = createCombo({
  root: $("voiceCombo"),
  name: "Giọng đọc",
  getGroups: voiceGroups,
  getValue: () => tts.voiceURI,
  getLabel: voiceLabel,
  onSelect: (v) => { tts.voiceURI = v; store.set({ voiceURI: v }); previewVoice(); },
  emptyText: "Không tìm thấy giọng phù hợp",
  match: matchTokenPrefix
});
// Danh sách giọng của hệ điều hành nạp bất đồng bộ
speechSynthesis.addEventListener("voiceschanged", () => { voiceCombo.refresh(); voiceCombo.rerender(); });

// ----- Model: nhóm theo nhà cung cấp -----
const PROVIDERS = {
  ollama: "Ollama · chạy cục bộ", lmstudio: "LM Studio · chạy cục bộ", llamacpp: "llama.cpp · chạy cục bộ",
  openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini", google: "Google Gemini",
  openrouter: "OpenRouter", groq: "Groq", mistral: "Mistral AI", deepseek: "DeepSeek", xai: "xAI", together: "Together AI"
};
const LOCAL_PROVIDERS = ["ollama", "lmstudio", "llamacpp", "local"];
let modelsLoading = false;

function providerOf(m) {
  if (m.provider) return String(m.provider).toLowerCase();
  const prefix = String(m.id).split(":")[0].toLowerCase();
  if (PROVIDERS[prefix]) return prefix;
  return m.group === "cloud" ? "cloud" : "ollama";
}
function providerTitle(p, m) {
  return m.provider_label || PROVIDERS[p] || (p === "cloud" ? "Nhà cung cấp khác (API)" : p.charAt(0).toUpperCase() + p.slice(1));
}
function modelName(m, p) {
  if (m.label) return m.label;
  const pre = p + ":";
  return String(m.id).toLowerCase().startsWith(pre) ? String(m.id).slice(pre.length) : String(m.id);
}

function modelGroups() {
  const map = new Map();
  for (const m of state.models) {
    const p = providerOf(m);
    if (!map.has(p)) {
      const local = LOCAL_PROVIDERS.includes(p);
      map.set(p, { key: p, title: providerTitle(p, m) + (local ? " · dự phòng" : ""), items: [] });
    }
    const g = map.get(p);
    const label = modelName(m, p);
    g.items.push({ value: m.id, label, sub: "", keywords: `${label} ${m.id} ${g.title}` });
  }
  const groups = [...map.values()];
  for (const g of groups) g.items.sort((a, b) => a.label.localeCompare(b.label));
  const isLocal = (g) => (LOCAL_PROVIDERS.includes(g.key) ? 1 : 0);
  groups.sort((a, b) => isLocal(a) - isLocal(b) || a.title.localeCompare(b.title, "vi"));   // model đám mây trước, model máy là dự phòng
  return groups;
}

// Model mặc định: ưu tiên model đám mây; chỉ dùng model chạy trên máy khi không có model đám mây
function preferredModel() {
  if (!state.models.length) return "";
  const cloud = state.models.find((m) => !LOCAL_PROVIDERS.includes(providerOf(m)) && isCloudModel(m.id));
  return (cloud || state.models[0]).id;
}

function modelLabel() {
  if (modelsLoading) return "Đang tải model…";
  const m = state.models.find((x) => x.id === state.model);
  if (m) return modelName(m, providerOf(m));
  return state.models.length ? "Chọn model" : "Chưa có model";
}

const modelCombo = createCombo({
  root: $("modelCombo"),
  name: "Model",
  getGroups: modelGroups,
  getValue: () => state.model,
  getLabel: modelLabel,
  onSelect: (v) => { state.model = v; store.set({ model: v }); warnScreenSharing(); },
  emptyText: "Không tìm thấy model phù hợp"
});
modelCombo.setDisabled(true);

// ---------- Menu ----------
function setMenu(open) {
  el.menu.hidden = !open;
  el.menuBtn.setAttribute("aria-expanded", String(open));
}
el.menuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  if (el.menu.hidden) closeAllCombos();
  setMenu(el.menu.hidden);
});
document.addEventListener("click", (e) => { if (!el.menu.hidden && !el.menu.contains(e.target)) setMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
el.miPosts.addEventListener("click", () => { setMenu(false); chrome.tabs.create({ url: POSTS_URL }); });
el.miReconnect.addEventListener("click", () => { setMenu(false); loadModels(); });

// ---------- Tuỳ chọn trong menu ----------
function renderOpts() {
  const { webSearch, browserControl, guideOnly } = state.opts;
  el.miSearch.setAttribute("aria-checked", String(!!webSearch));
  el.miBrowser.setAttribute("aria-checked", String(!!browserControl));
  el.miGuideOnly.setAttribute("aria-checked", String(!!guideOnly));
}
function toggleOpt(key) {
  state.opts[key] = !state.opts[key];
  renderOpts();
  store.set({ opts: state.opts });
}
// Báo rõ khi model đám mây sẽ nhận nội dung trang và ảnh chụp màn hình
function warnScreenSharing() {
  if ((!state.opts.browserControl && !state.opts.guideOnly) || !isCloudModel(state.model)) return;
  showBanner("Chế độ thao tác/hướng dẫn với model đám mây sẽ gửi nội dung trang và ảnh chụp màn hình tới nhà cung cấp model. Tắt chế độ này khi làm việc với trang nhạy cảm.", { label: "Đã hiểu", action: hideBanner });
}
el.miSearch.addEventListener("click", () => toggleOpt("webSearch"));
el.miBrowser.addEventListener("click", () => { toggleOpt("browserControl"); warnScreenSharing(); });
el.miGuideOnly.addEventListener("click", () => { toggleOpt("guideOnly"); warnScreenSharing(); });

// ---------- Model ----------
function fillModels() {
  if (state.models.length && !state.models.some((m) => m.id === state.model)) state.model = preferredModel();
  modelCombo.setDisabled(!state.models.length);
  modelCombo.refresh();
}

async function loadModels() {
  el.dot.className = "dot";
  modelsLoading = true;
  modelCombo.refresh();
  try {
    const res = await fetch(`${BRIDGE}/models`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    state.models = (data && data.models) || [];
    modelsLoading = false;
    fillModels();
    el.dot.className = "dot ok";
    loadSkills();
    if (state.models.length) hideBanner();
    else showBanner("Bridge đang chạy nhưng chưa có model nào. Kiểm tra Ollama và các biến môi trường API key của Bridge (xem ENV.md).", { label: "Thử lại", action: loadModels });
  } catch (_) {
    state.models = [];
    modelsLoading = false;
    fillModels();
    el.dot.className = "dot off";
    showBanner("Chưa kết nối được Bridge (127.0.0.1:8787).", { label: "Thử lại", action: loadModels });
  }
}

// ---------- Đính kèm file ----------
function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

async function addFiles(fileList) {
  for (const file of Array.from(fileList)) {
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      showBanner(`File "${file.name}" lớn hơn ${MAX_FILE_MB} MB nên không đính kèm được.`, { error: true, label: "Đóng", action: hideBanner });
      continue;
    }
    if (state.attachments.some((a) => a.name === file.name && a.size === file.size)) continue;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    try {
      if (IMAGE_EXT.includes(ext)) {
        if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
          showBanner(`Ảnh "${file.name}" lớn hơn ${MAX_IMAGE_MB} MB nên không đính kèm được.`, { error: true, label: "Đóng", action: hideBanner });
          continue;
        }
        const mime = /^image\/(png|jpeg|webp|gif)$/i.test(file.type || "") ? file.type : "image/" + (ext === "jpg" ? "jpeg" : ext);
        state.attachments.push({ name: file.name, mime, size: file.size, kind: "image", base64: await readAsBase64(file) });
      } else if (TEXT_EXT.includes(ext)) {
        state.attachments.push({ name: file.name, mime: file.type, size: file.size, kind: "text", text: await file.text() });
      } else {
        state.attachments.push({ name: file.name, mime: file.type, size: file.size, kind: "binary", base64: await readAsBase64(file) });
      }
    } catch (_) {
      showBanner(`Không đọc được file "${file.name}".`, { error: true, label: "Đóng", action: hideBanner });
    }
  }
  renderAttachments();
}

function renderAttachments() {
  el.attachRow.innerHTML = "";
  el.attachRow.hidden = !state.attachments.length;
  state.attachments.forEach((a, i) => {
    const chip = document.createElement("span");
    chip.className = "file-chip";
    if (a.kind === "image" && a.base64 && a.mime) {
      const img = document.createElement("img");
      img.src = `data:${a.mime};base64,${a.base64}`;
      img.alt = "";
      chip.appendChild(img);
    }
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = (isImageAttachment(a) ? "🖼 " : "") + a.name;
    name.title = a.name;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.setAttribute("aria-label", "Bỏ file " + a.name);
    rm.addEventListener("click", () => { state.attachments.splice(i, 1); renderAttachments(); });
    chip.append(name, rm);
    el.attachRow.appendChild(chip);
  });
}

el.attachBtn.addEventListener("click", () => el.fileInput.click());
el.fileInput.addEventListener("change", async () => { await addFiles(el.fileInput.files); el.fileInput.value = ""; });
function imageUrlFromText(text) {
  const s = String(text || "").trim();
  if (!/^https?:\/\/[^\s]+$/i.test(s)) return "";
  try {
    const u = new URL(s);
    return /\.(png|jpe?g|webp|gif)$/i.test(u.pathname) ? u.href : "";
  } catch (_) { return ""; }
}

function imageLinkName(url) {
  try {
    const n = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
    return n || "Ảnh từ liên kết";
  } catch (_) { return "Ảnh từ liên kết"; }
}

function addImageLink(url, name) {
  if (state.attachments.some((a) => a.kind === "image_url" && a.url === url)) return false;
  state.attachments.push({ name: name || imageLinkName(url), mime: "", size: 0, kind: "image_url", url });
  renderAttachments();
  showBanner("Đã đính kèm ảnh từ liên kết. Ảnh được tải về khi gửi cho model đám mây.", { label: "Đóng", action: hideBanner });
  return true;
}

function insertIntoInput(text) {
  const start = el.input.selectionStart == null ? el.input.value.length : el.input.selectionStart;
  const end = el.input.selectionEnd == null ? el.input.value.length : el.input.selectionEnd;
  el.input.value = el.input.value.slice(0, start) + text + el.input.value.slice(end);
  el.input.setSelectionRange(start + text.length, start + text.length);
  autoGrow();
  el.input.focus();
}

function droppedItem(e) {
  const dt = e.dataTransfer;
  if (!dt) return null;
  const html = dt.getData("text/html") || "";
  const a = /<a[^>]+href=["']([^"']+)["']/i.exec(html);
  if (a && /^https?:/i.test(a[1])) return { text: a[1], image: !!imageUrlFromText(a[1]) };
  const img = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
  if (img && /^https?:\/\//i.test(img[1])) return { text: img[1], image: true };
  const raw = (dt.getData("text/uri-list") || "").split(/\r?\n/).find((x) => x && !x.startsWith("#")) || dt.getData("text/plain") || "";
  const text = raw.trim();
  return text ? { text, image: !!imageUrlFromText(text) } : null;
}

el.dock.addEventListener("dragover", (e) => { e.preventDefault(); el.dock.classList.add("drop"); });
el.dock.addEventListener("dragleave", () => el.dock.classList.remove("drop"));
el.dock.addEventListener("drop", (e) => {
  e.preventDefault();
  el.dock.classList.remove("drop");
  if (state.busy) return;
  const dt = e.dataTransfer;
  if (dt && dt.files && dt.files.length) { addFiles(dt.files); return; }
  const item = droppedItem(e);
  if (!item) return;
  if (item.image) addImageLink(item.text, imageLinkName(item.text));
  else insertIntoInput(item.text);
});

// Dán ảnh từ clipboard, hoặc dán một liên kết ảnh: đính kèm để gửi cho model
el.input.addEventListener("paste", (e) => {
  if (state.busy) return;
  const dt = e.clipboardData;
  if (!dt) return;
  const files = [];
  for (const it of Array.from(dt.items || [])) {
    if (it.kind === "file" && /^image\//i.test(it.type || "")) {
      const f = it.getAsFile();
      if (f) files.push(f);
    }
  }
  if (!files.length) {
    for (const f of Array.from(dt.files || [])) if (/^image\//i.test(f.type || "")) files.push(f);
  }
  if (files.length) { e.preventDefault(); addFiles(files); return; }
  const url = imageUrlFromText(dt.getData("text/plain"));
  if (!url) return;
  e.preventDefault();
  addImageLink(url, "Ảnh từ liên kết");
});

// ---------- Gửi tin nhắn ----------
function errorText(err) {
  if (err && (err.fromBridge || err.userMessage)) return err.userMessage || err.message;
  return `Không kết nối được Bridge (${BRIDGE}). Hãy chạy server Bridge rồi thử lại.`;
}

// Gọi model qua Bridge, nhận câu trả lời dần dần; onText nhận toàn bộ văn bản đã nhận được tới lúc này
// Bridge có thể chèn dòng sự kiện (bắt đầu bằng ký tự 0x1E, ví dụ "Đang tra cứu...") giữa dòng chữ trả lời
function parseStream(raw) {
  const events = [];
  const text = raw
    .replace(/\x1e([^\n]*)(\n|$)/g, (_, json, nl) => {
      if (nl) { try { events.push(JSON.parse(json)); } catch (_) { /* bỏ qua dòng hỏng */ } }   // dòng chưa trọn thì chờ đoạn sau
      return "";
    })
    .replace(/\n{3,}/g, "\n\n");
  return { text, events };
}

// Gọi model qua Bridge, nhận câu trả lời dần dần; onText nhận toàn bộ chữ đã nhận được tới lúc này
async function streamModel(messages, { signal, onText, onEvent, extra = {} } = {}) {
  const res = await fetch(`${BRIDGE}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: state.model, messages, options: { ...state.opts, events: true, ...extra } }),
    signal
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const err = new Error(`Bridge trả về lỗi ${res.status}. ${detail.slice(0, 300)}`.trim());
    err.fromBridge = true;
    throw err;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  let text = "";
  let seen = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    const parsed = parseStream(raw);
    text = parsed.text;
    for (; seen < parsed.events.length; seen++) if (onEvent) onEvent(parsed.events[seen]);
    if (onText) onText(text);
  }
  return text;
}

// Danh sách trạng thái ("Đang tra cứu...") hiện phía trên câu trả lời
function makeStatus() {
  const items = [];
  return {
    add(ev) {
      if (!ev || ev.type !== "status" || !ev.text) return;
      if (items.length && items[items.length - 1].busy) items.pop();   // "Đang..." được thay bằng kết quả
      items.push({ text: ev.text, fail: ev.kind === "fail", busy: /^Đang /.test(ev.text) });
    },
    html(streaming) {
      if (!items.length) return "";
      return '<div class="status">' + items.map((x) => {
        const t = x.busy && !streaming ? x.text.replace(/^Đang /, "Đã ") : x.text;
        return `<div class="${x.fail ? "fail" : ""}">${x.busy && streaming ? "🔎 " : x.fail ? "⚠️ " : "✓ "}${esc(t)}</div>`;
      }).join("") + "</div>";
    }
  };
}

async function send() {
  const text = el.input.value.trim();
  if ((!text && !state.attachments.length) || state.busy) return;
  if (!state.model) {
    showBanner("Chưa có model để dùng. Hãy kết nối Bridge trước.", { error: true, label: "Thử lại", action: loadModels });
    return;
  }
  stopSpeaking();

  const attachments = state.attachments;
  state.attachments = [];
  renderAttachments();
  if (attachments.length) state.lastSource = attachments.map((a) => a.name).join(", ");

  if (el.empty.parentNode) el.empty.remove();

  const hit = /^\/([a-z0-9_-]+)(?=\s|$)/.exec(text);
  if (hit && state.skills.some((k) => k.name === hit[1])) setActiveSkill(hit[1]);

  const msg = { role: "user", content: text || "(Đã gửi file đính kèm)", attachments };
  state.messages.push(msg);
  addUserBubble(text, attachments, state.messages.length - 1);
  if (attachments.some(isImageAttachment) && !isCloudModel(state.model)) {
    addMessage("system", "Model đang dùng chạy trên máy nên không xem được ảnh. Ảnh vẫn được lưu trong cuộc trò chuyện nhưng Bridge sẽ bỏ qua khi gửi model.");
  }
  el.input.value = "";
  autoGrow();

  await runTurn(msg, text, attachments, false);
}

// Chạy một lượt trả lời (gửi mới hoặc gửi lại) và khoá nút Gửi trong lúc chờ
async function runTurn(msg, text, attachments, retry = false) {
  const ctrl = new AbortController();
  state.ctrl = ctrl;
  setBusy(true);
  try {
    // Bật "Thao tác trình duyệt" hoặc "Chỉ hướng dẫn": model nhìn được trang đang mở
    if (state.opts.browserControl || state.opts.guideOnly) await sendAgent(msg, text, attachments, ctrl, retry);
    else await sendPlain(msg, text, attachments, ctrl, retry);
  } finally {
    state.ctrl = null;
    setBusy(false);
  }
}

// Hoàn tác tin nhắn vừa gửi để người dùng gửi lại được
function rollback(text, attachments) {
  state.messages.pop();
  // Bỏ nút Gửi lại của tin vừa hoàn tác để không trỏ sai chỉ số tin nhắn
  const users = el.msgs.querySelectorAll(".msg.user");
  const last = users[users.length - 1];
  if (last) {
    last.dataset.mi = "";
    const meta = last.querySelector(".meta");
    if (meta) meta.remove();
  }
  if (!el.input.value) { el.input.value = text; autoGrow(); }
  state.attachments = attachments;
  renderAttachments();
}

// Gửi lại từ một tin nhắn người dùng: bỏ mọi tin phía sau rồi cho model trả lời lại
function retryUser(bubble) {
  if (state.busy) return;
  const raw = bubble.dataset.mi;
  if (raw == null || raw === "") return;
  const u = Number(raw);
  if (!Number.isFinite(u) || !state.messages[u] || state.messages[u].role !== "user") return;
  const userMsg = state.messages[u];
  stopSpeaking();
  state.messages.length = u + 1;
  while (bubble.nextSibling) bubble.nextSibling.remove();
  runTurn(userMsg, userMsg.content, userMsg.attachments || [], true);
}

async function sendPlain(msg, text, attachments, ctrl, retry = false) {
  const answerModel = state.model;
  const bubble = addMessage("assistant", "");
  bubble.classList.add("typing");
  const st = makeStatus();
  let acc = "";
  const paint = (streaming) => {
    bubble.classList.remove("typing");
    bubble.innerHTML = st.html(streaming) + renderMarkdown(acc);
    scrollDown();
  };
  try {
    await streamModel(state.messages, {
      signal: ctrl.signal,
      onText: (t) => { acc = t; paint(true); },
      onEvent: (ev) => { st.add(ev); paint(true); }
    });
    bubble.classList.remove("typing");
    if (acc) {
      paint(false);
      state.messages.push({ role: "assistant", content: acc });
      addMeta(bubble, acc, answerModel);
      if (tts.on) speak(acc);
      offerSave(acc);
    } else {
      bubble.textContent = "(Model không trả về nội dung)";
    }
    stripAttachmentData(msg);
  } catch (err) {
    bubble.classList.remove("typing");
    if (err && err.name === "AbortError") {
      // Người dùng bấm Dừng: giữ phần đã nhận
      if (acc) {
        paint(false);
        state.messages.push({ role: "assistant", content: acc });
        addMeta(bubble, acc, answerModel);
      } else bubble.textContent = "(Đã dừng)";
      stripAttachmentData(msg);
    } else {
      bubble.classList.add("error");
      bubble.textContent = errorText(err);
      el.dot.className = "dot off";
      if (!retry) rollback(text, attachments);
    }
  }
}

// ---------- Chế độ điều khiển trình duyệt ----------
// Model chạy trên máy (Ollama, LM Studio) có ngữ cảnh nhỏ hơn; còn lại là model đám mây của nhà cung cấp
function isCloudModel(id) { return !/^(ollama|lmstudio|llamacpp|local):/i.test(String(id || "")); }

async function sendAgent(msg, text, attachments, ctrl, retry = false) {
  let result;
  const answerModel = state.model;
  const ui = agentUi(ctrl.signal);
  try {
    result = await VvcAgent.run({
      history: state.messages,
      guideOnly: !!state.opts.guideOnly,
      cloud: isCloudModel(answerModel),       // model đám mây xem được nhiều phần tử hơn và được làm nhiều bước hơn
      signal: ctrl.signal,
      callModel: (messages, { systemExtra, onText }) => streamModel(messages, {
        signal: ctrl.signal, onText, extra: { systemExtra },
        onEvent: (ev) => { if (ev && ev.type === "status") ui.step(ev.text, ev.kind === "fail" ? "fail" : ""); }
      }),
      ui
    });
  } catch (err) {
    const bubble = addMessage("assistant", "");
    bubble.classList.add("error");
    bubble.textContent = errorText(err);
    if (!(err && err.userMessage)) el.dot.className = "dot off";   // lỗi mạng/Bridge thì đèn chuyển đỏ
    if (!retry && (!err || !err.stepsDone)) rollback(text, attachments);   // chưa thao tác gì thì cho gửi lại; đã thao tác rồi thì giữ lịch sử
    return;
  }

  const finalText = result.text || "";
  const log = result.steps.length ? `[Các thao tác đã thực hiện: ${result.steps.slice(-8).join("; ")}]\n` : "";
  state.messages.push({ role: "assistant", content: (log + finalText).trim() || "(Đã dừng)" });
  if (finalText) {
    const answers = el.msgs.querySelectorAll(".msg.assistant");
    const last = answers[answers.length - 1];
    if (last && !last.querySelector(".meta")) addMeta(last, finalText, answerModel);
  }
  stripAttachmentData(msg);
  if (result.stopped) addMessage("system", "Đã dừng.");
  else {
    if (tts.on && finalText) speak(finalText);
    if (finalText) offerSave(finalText);
  }
}

// Cầu nối giữa vòng lặp tác tử và giao diện chat
function agentUi(signal) {
  return {
    turn() {
      const bubble = addMessage("assistant", "");
      bubble.classList.add("typing");
      return {
        update(t) { if (t) { bubble.classList.remove("typing"); bubble.innerHTML = renderMarkdown(t); scrollDown(); } },
        finish(t) { bubble.classList.remove("typing"); if (t) bubble.innerHTML = renderMarkdown(t); else bubble.remove(); },
        remove() { bubble.remove(); }
      };
    },
    step(text, kind) {
      const d = document.createElement("div");
      d.className = "msg step " + (kind || "");
      d.textContent = (kind === "ok" ? "✓ " : kind === "fail" ? "✗ " : kind === "wait" ? "⏳ " : "") + text;
      el.msgs.appendChild(d);
      scrollDown();
    },
    // Hỏi người dùng trước khi làm việc nhạy cảm (đăng bài, gửi, xóa, thanh toán...)
    confirm({ reason, target }) {
      return new Promise((resolve) => {
        const card = document.createElement("div");
        card.className = "msg confirm";
        const title = document.createElement("div"); title.className = "title"; title.textContent = "Cần bạn xác nhận";
        const why = document.createElement("div"); why.textContent = reason;
        const tg = document.createElement("div"); tg.className = "target"; tg.textContent = target ? `Phần tử: ${target.role}${target.name ? ` "${target.name}"` : ""}` : "";
        const row = document.createElement("div"); row.className = "row";
        const yes = document.createElement("button"); yes.type = "button"; yes.className = "primary"; yes.textContent = "Cho phép";
        const no = document.createElement("button"); no.type = "button"; no.textContent = "Từ chối";
        row.append(yes, no);
        card.append(title, why, tg, row);
        el.msgs.appendChild(card);
        scrollDown();
        const settle = (ok) => {
          signal.removeEventListener("abort", onAbort);
          row.textContent = ok ? "Đã cho phép." : "Đã từ chối.";
          resolve(ok);
        };
        const onAbort = () => settle(false);
        yes.addEventListener("click", () => settle(true));
        no.addEventListener("click", () => settle(false));
        signal.addEventListener("abort", onAbort);
      });
    }
  };
}

// ---------- Lưu bài viết, tạo ảnh, kiểm tra hệ thống ----------
// Gọi Bridge và trả về { ok, status, data }. Ném lỗi khi không nối được Bridge.
async function bridgeJson(path, { method = "GET", body, timeout = 15000 } = {}) {
  const res = await fetch(BRIDGE + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout)
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* không phải JSON */ }
  return { ok: res.ok, status: res.status, data };
}

const netError = () => `Không kết nối được Bridge (${BRIDGE}). Hãy chạy server Bridge rồi thử lại.`;

// Câu trả lời trông như có bài viết theo mẫu của skill ("### Bài 1 — ..." kèm "Nội dung bài viết")
function looksLikePosts(t) {
  return /(^|\n)\s*(?:#{1,6}\s*|\*\*\s*)?(?:Bài|Bai|Post)\s*\d+/i.test(t) && /nội dung|noi dung|caption/i.test(t);
}

function div(cls, text) {
  const d = document.createElement("div");
  if (cls) d.className = cls;
  if (text !== undefined) d.textContent = text;
  return d;
}

function button(label, cls, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener("click", onClick);
  return b;
}

async function offerSave(text) {
  if (!looksLikePosts(text)) return;
  let r;
  try {
    r = await bridgeJson("/posts/import", { method: "POST", body: { text, skill: state.activeSkill || null, source_name: state.lastSource || null, dry_run: true } });
  } catch (_) { return; }
  if (!r.ok || !r.data || !r.data.count) return;     // không có bài theo mẫu thì im lặng
  buildSaveCard(text, r.data);
}

function warnLines(list) {
  const shown = list.slice(0, 4).map((w) => "⚠ " + w);
  if (list.length > 4) shown.push(`… và ${list.length - 4} cảnh báo nữa`);
  return shown.join("\n");
}

function buildSaveCard(text, preview) {
  const card = div("msg actions");
  card.appendChild(div("title", `Tìm thấy ${preview.count} bài viết trong câu trả lời`));
  if (preview.warnings && preview.warnings.length) {
    const w = div("warns", warnLines(preview.warnings));
    w.style.whiteSpace = "pre-wrap";
    card.appendChild(w);
  }
  const row = div("row");
  const result = div("result");
  result.hidden = true;
  const progress = div("progress");
  progress.hidden = true;

  const save = button("Lưu vào danh sách bài viết", "primary", async () => {
    save.disabled = true;
    save.textContent = "Đang lưu…";
    try {
      const r = await bridgeJson("/posts/import", { method: "POST", body: { text, skill: state.activeSkill || null, source_name: state.lastSource || null } });
      if (!r.ok) throw Object.assign(new Error((r.data && r.data.message) || `Bridge trả về lỗi ${r.status}.`), { shown: true });
      showSaved(r.data, row, result, progress, save);
    } catch (err) {
      result.hidden = false;
      result.className = "result err";
      result.textContent = err.shown ? err.message : netError();
      save.disabled = false;
      save.textContent = "Thử lưu lại";
    }
  });
  row.appendChild(save);
  card.append(row, result, progress);
  el.msgs.appendChild(card);
  scrollDown();
}

function showSaved(data, row, result, progress, saveBtn) {
  const parts = [`Đã lưu ${data.created} bài mới`];
  if (data.updated) parts.push(`cập nhật ${data.updated} bài`);
  if (data.skipped) parts.push(`bỏ qua ${data.skipped} bài (đã duyệt hoặc đã đăng)`);
  result.hidden = false;
  result.className = "result";
  result.textContent = parts.join(", ") + ". Các bài đang ở trạng thái nháp, chưa gửi lên Facebook.";
  saveBtn.remove();

  const ids = (data.results || []).filter((x) => x.action !== "skipped").map((x) => x.id);
  if (ids.length) {
    const img = button(`Tạo ảnh cho ${ids.length} bài`, "primary", async () => {
      img.disabled = true;
      progress.hidden = false;
      progress.textContent = "Đang gửi yêu cầu tạo ảnh…";
      try {
        const r = await bridgeJson("/images/generate", { method: "POST", body: { post_ids: ids, only_missing: true } });
        if (!r.ok) throw Object.assign(new Error((r.data && r.data.message) || `Bridge trả về lỗi ${r.status}.`), { shown: true });
        if (!r.data.queued) { progress.textContent = r.data.message || "Không có bài nào cần tạo ảnh."; return; }
        pollImages(progress);
      } catch (err) {
        progress.textContent = err.shown ? err.message : netError();
        img.disabled = false;
      }
    });
    row.appendChild(img);
  }
  row.appendChild(button("Mở danh sách bài viết", "", () => chrome.tabs.create({ url: POSTS_URL })));
}

// Hỏi tiến độ tạo ảnh mỗi 2 giây cho tới khi xong
function pollImages(box) {
  const tick = async () => {
    if (!box.isConnected) return;
    let s;
    try {
      const r = await bridgeJson("/images/status");
      s = r.data;
    } catch (_) {
      box.textContent = netError();
      return;
    }
    const finished = s && !s.running && s.done + s.failed >= s.total;
    if (!s || !s.total) { box.textContent = "Chưa có ảnh nào đang được tạo."; return; }
    if (!finished) {
      const n = s.done + s.failed + 1;
      box.textContent = `Đang tạo ảnh ${Math.min(n, s.total)}/${s.total}` + (s.current && s.current.topic ? `: ${s.current.topic}` : "") + (s.failed ? ` (${s.failed} lỗi)` : "");
      setTimeout(tick, 2000);
      return;
    }
    const lines = [`Xong: ${s.done} ảnh` + (s.failed ? `, ${s.failed} lỗi` : "") + "."];
    for (const e of (s.errors || []).slice(-3)) lines.push(`Bài ${e.id}: ${e.message}`);
    if (s.message && !(s.errors || []).some((e) => e.message === s.message)) lines.push(s.message);
    box.style.whiteSpace = "pre-wrap";
    box.textContent = lines.join("\n");
  };
  tick();
}

// Kiểm tra cơ sở dữ liệu, khóa tạo ảnh và thư mục ảnh rồi báo cáo bằng tiếng Việt
async function runSystemCheck() {
  if (el.empty.parentNode) el.empty.remove();
  const card = div("msg report");
  card.appendChild(div("title", "Kiểm tra hệ thống đăng bài"));
  const body = div("line", "Đang kiểm tra…");
  card.appendChild(body);
  el.msgs.appendChild(card);
  scrollDown();
  const add = (ok, text) => card.appendChild(div("line " + (ok ? "ok" : "fail"), text));
  try {
    const [db, img] = await Promise.all([
      bridgeJson("/posts/status", { timeout: 15000 }),
      bridgeJson("/images/check", { timeout: 25000 })
    ]);
    body.remove();
    if (db.data && db.data.ok) add(true, `Cơ sở dữ liệu: kết nối được (database ${db.data.database}, đã lưu ${db.data.posts} bài).`);
    else add(false, `Cơ sở dữ liệu: ${(db.data && db.data.message) || "Bridge bản cũ chưa có tính năng này, hãy cập nhật Bridge."}`);
    const d = img.data;
    if (!d) { add(false, "Tạo ảnh: Bridge bản cũ chưa có tính năng này, hãy cập nhật Bridge."); return; }
    const shape = { square: "ảnh vuông", landscape: "ảnh ngang", portrait: "ảnh dọc" }[d.aspect] || "";
    if (d.provider_ok) add(true, `Tạo ảnh: dùng ${d.provider_label}, model ${d.model}${shape ? ", " + shape : ""} (mỗi ảnh tính phí theo nhà cung cấp).`);
    else add(false, `Tạo ảnh: ${d.message || "chưa cấu hình"}`);
    if (d.media_ok) add(true, `Thư mục lưu ảnh: ${d.media_dir}`);
    else add(false, `Thư mục lưu ảnh: ${d.media_error || d.media_dir}`);
  } catch (_) {
    body.textContent = netError();
    body.className = "line fail";
  }
  scrollDown();
}

el.miCheck.addEventListener("click", () => { setMenu(false); runSystemCheck(); });

// Nút "Dừng" trên thanh báo của trang cũng dừng được trợ lý
chrome.runtime.onMessage.addListener((m) => { if (m && m.type === "vvc:stop") stop(); });

// Lượt sau không gửi lại nội dung file nữa, chỉ giữ tên file
function stripAttachmentData(msg) {
  msg.attachments = (msg.attachments || []).map((a) => ({ name: a.name, kind: "omitted" }));
}

function stop() { if (state.ctrl) state.ctrl.abort(); }

// Câu hỏi nhanh trên màn hình trống: bấm là gửi luôn cho model
for (const btn of el.empty.querySelectorAll(".suggest-btn")) {
  btn.addEventListener("click", () => {
    if (state.busy) return;
    el.input.value = btn.dataset.q;
    send();
  });
}

el.send.addEventListener("click", () => (state.busy ? stop() : send()));
// ---------- Gợi ý skill khi gõ "/" ----------
async function loadSkills() {
  try {
    const res = await fetch(`${BRIDGE}/skills`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    state.skills = ((await res.json()).skills) || [];
  } catch (_) {
    state.skills = [];   // Bridge bản cũ chưa có skill
  }
}

function setActiveSkill(name) {
  state.activeSkill = name || "";
  el.skillBadge.hidden = !name;
  el.skillBadge.textContent = name ? `Đang dùng skill /${name} (bấm + ở đầu trang để thoát)` : "";
}

const slash = { open: false, items: [], active: 0 };

function hideSlash() {
  slash.open = false;
  el.slash.hidden = true;
}

function renderSlash() {
  el.slash.innerHTML = "";
  slash.items.forEach((sk, i) => {
    const row = document.createElement("div");
    row.className = "slash-item" + (i === slash.active ? " active" : "");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(i === slash.active));
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = "/" + sk.name;
    const desc = document.createElement("span");
    desc.className = "desc";
    desc.textContent = (sk.description || "Không có mô tả") + (sk.web ? " · có tra cứu web" : "");
    row.append(name, desc);
    row.addEventListener("mousedown", (e) => e.preventDefault());   // giữ con trỏ trong ô nhập
    row.addEventListener("click", () => pickSlash(i));
    el.slash.appendChild(row);
  });
  const cur = el.slash.children[slash.active];
  if (cur) cur.scrollIntoView({ block: "nearest" });
}

function updateSlash() {
  const m = /^\/([a-z0-9_-]*)$/.exec(el.input.value);   // chỉ gợi ý khi đang gõ tên skill ở đầu tin nhắn
  if (!m || !state.skills.length) return hideSlash();
  slash.items = state.skills.filter((sk) => sk.name.includes(m[1]));
  if (!slash.items.length) return hideSlash();
  slash.active = Math.min(slash.active, slash.items.length - 1);
  slash.open = true;
  el.slash.hidden = false;
  renderSlash();
}

function pickSlash(i) {
  const sk = slash.items[i];
  if (!sk) return;
  el.input.value = "/" + sk.name + " ";
  hideSlash();
  autoGrow();
  el.input.focus();
}

el.input.addEventListener("input", () => { autoGrow(); slash.active = 0; updateSlash(); });
el.input.addEventListener("blur", () => setTimeout(hideSlash, 150));
el.input.addEventListener("keydown", (e) => {
  if (slash.open && !e.isComposing) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      slash.active = (slash.active + (e.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length;
      renderSlash();
      return;
    }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickSlash(slash.active); return; }
    if (e.key === "Escape") { e.preventDefault(); hideSlash(); return; }
  }
  // Bỏ qua Enter khi đang gõ tiếng Việt bằng bộ gõ (IME)
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    send();
  }
});

el.newChat.addEventListener("click", () => { stop(); stopSpeaking(); welcome(); el.input.focus(); });

// ---------- Khởi động ----------
(async () => {
  el.send.innerHTML = ICON_SEND;
  const saved = await store.get(["model", "opts", "tts", "voiceURI"]);
  if (saved.model) state.model = saved.model;
  if (saved.opts) state.opts = { ...state.opts, ...saved.opts };
  tts.on = !!saved.tts;
  tts.voiceURI = saved.voiceURI || "";
  voiceCombo.refresh();
  renderOpts();
  renderTts();
  welcome();
  loadModels();
})();
