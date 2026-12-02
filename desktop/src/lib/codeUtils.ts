export type CodeDetectedBy = "extension" | "content" | "none";

export interface CodeDetection {
  language: string;
  detectedBy: CodeDetectedBy;
}

export interface FormatResult {
  text: string;
  error?: string;
}

const EXT_LANG: Record<string, string> = {
  ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript",
  py: "python", pyw: "python", json: "json", jsonc: "json",
  html: "html", htm: "html", vue: "vue", svelte: "svelte",
  css: "css", scss: "scss", sass: "scss", less: "less",
  md: "markdown", markdown: "markdown",
  sql: "sql", sh: "shell", bash: "shell", zsh: "shell", ps1: "powershell",
  xml: "xml", svg: "xml", yaml: "yaml", yml: "yaml",
  java: "java", cs: "csharp", c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp",
  php: "php", go: "go", rs: "rust", swift: "swift", kt: "kotlin", kts: "kotlin", dart: "dart",
  toml: "toml", ini: "ini", cfg: "ini",
  bat: "bat", cmd: "bat", env: "ini", diff: "diff", patch: "diff",
};

function detectByContent(code: string): string {
  const sample = code.replace(/^﻿/, "").trimStart().slice(0, 12000);
  if (!sample) return "text";
  if (sample.startsWith("<?xml")) return "xml";
  if (/<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i.test(sample)) return "html";
  if (sample.startsWith("{") || sample.startsWith("[") || sample.startsWith("\n{") || sample.startsWith("\n[")) {
    const body = sample.trim();
    try { JSON.parse(body); return "json"; } catch { /* có thể là mã nguồn */ }
    if (/"(?:[^"\\]|\\.)+"\s*:/.test(body) && !/\b(?:function|const|let|var|=>|import\s|export\s)\b/.test(body.slice(0, 4000))) return "json";
    if (!/\b(?:function|const|let|var|=>|import\s|export\s)\b|;/.test(body.slice(0, 400))) return "json";
  }
  if (sample.startsWith("#!")) {
    const first = sample.split("\n")[0].toLowerCase();
    if (first.includes("python")) return "python";
    if (first.includes("node")) return "javascript";
    if (/(?:bash|zsh|\bsh\b)/.test(first)) return "shell";
  }
  if (/(?:^|\n)\s*(?:async\s+def|def|class|import|from)\s+[A-Za-z_.]/.test(sample)
    && !/\b(?:function|const|let|var)\b|=>/.test(sample.slice(0, 4000))) return "python";
  const jsx = /<\/[A-Z]|<[A-Z][\w.]*(?:\s|\/?>)/.test(sample);
  if (/\b(?:interface|type)\s+[A-Za-z_$]|:\s*(?:string|number|boolean|void|any|unknown)\b|\benum\s+[A-Za-z_$]|\bimplements\b|\bas\s+const\b/.test(sample)) {
    return jsx ? "tsx" : "typescript";
  }
  if (jsx) return "jsx";
  if (/\b(?:function|const|let|var|=>|import\s|export\s|require\()/.test(sample)) return "javascript";
  if (/(?:^|\n)\s*(?:[.#][\w-]+|@media|@import|@font-face|[a-zA-Z][\w-]*)\s*\{[^}]*:[^}]*\}/.test(sample)) return "css";
  if (/<([a-zA-Z][\w:-]*)(?:\s[^<>]*)?\/?>/.test(sample) && /<\/[a-zA-Z][\w:-]*>/.test(sample)) return "html";
  if (/\bSELECT\b[\s\S]+\bFROM\b/i.test(sample)) return "sql";
  if (/^(?:#{1,6}\s+\S|```)/m.test(sample)) return "markdown";
  if (/^\s*[\w.-]+\s*:\s+\S/m.test(sample) && !/[{};]/.test(sample)) return "yaml";
  if (/^\s*\[[^\]]+\]\s*$/m.test(sample) && /^\s*[\w.-]+\s*=/m.test(sample)) return "toml";
  if (/^\s*[\w.-]+\s*=\s*\S/m.test(sample)) return "ini";
  return "text";
}

export function detectLanguageInfo(fileName: string, code: string): CodeDetection {
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  if (EXT_LANG[ext]) return { language: EXT_LANG[ext], detectedBy: "extension" };
  const language = detectByContent(code);
  return { language, detectedBy: language === "text" ? "none" : "content" };
}

export function detectLanguage(fileName: string, code: string): string {
  return detectLanguageInfo(fileName, code).language;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] as string));
}

const KEYWORDS: Record<string, string[]> = {
  javascript: "break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await".split(" "),
  typescript: "break case catch class const continue debugger default delete do else enum export extends finally for from function if implements import in instanceof interface keyof let namespace new of private protected public readonly return static super switch this throw try type typeof var void while with yield async await as satisfies".split(" "),
  python: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield".split(" "),
  java: "abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long new package private protected public return short static super switch synchronized this throw throws try void volatile while".split(" "),
  csharp: "abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while".split(" "),
  cpp: "alignas alignof auto bool break case catch char class const constexpr continue decltype default delete do double else enum explicit export extern false float for friend goto if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while".split(" "),
  c: "auto break case char const continue default do double else enum extern float for goto if int long register return short signed sizeof static struct switch typedef union unsigned void volatile while".split(" "),
  go: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var".split(" "),
  rust: "as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while async await dyn".split(" "),
  php: "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new null or print private protected public readonly require require_once return static switch throw trait true try unset use var while xor yield".split(" "),
  sql: "select from where and or not insert into values update set delete create table alter drop index view join left right inner outer on group by order having limit offset union all distinct as case when then else end null is like in between exists".split(" "),
  shell: "if then else elif fi for while do done case esac function in export local return break continue".split(" "),
  powershell: "if else elseif switch foreach for while do until break continue function param return try catch finally throw in".split(" "),
  yaml: "true false null yes no on off".split(" "),
  toml: "true false".split(" "),
  ini: "true false".split(" "),
};

interface Rule { source: string; cls: string }

function rulesFor(language: string): Rule[] {
  const common: Rule[] = [
    { source: String.raw`\/\*[\s\S]*?\*\/`, cls: "comment" },
    { source: String.raw`\/\/[^\n]*`, cls: "comment" },
    { source: String.raw`<!--[\s\S]*?-->`, cls: "comment" },
  ];
  if (["python", "shell", "powershell", "yaml", "toml", "ini"].includes(language)) {
    common.push({ source: String.raw`#[^\n]*`, cls: "comment" });
  }
  if (language === "sql") common.push({ source: String.raw`--[^\n]*`, cls: "comment" });
  const strings: Rule[] = [
    { source: String.raw`"(?:\\.|[^"\\])*"`, cls: "string" },
    { source: String.raw`'(?:\\.|[^'\\])*'`, cls: "string" },
    { source: String.raw`\`(?:\\.|[^\`\\])*\``, cls: "string" },
  ];
  const base: Rule[] = [...common, ...strings];
  if (language === "json") {
    base.unshift({ source: String.raw`"(?:\\.|[^"\\])*"(?=\s*:)`, cls: "key" });
  }
  if (["html", "xml", "vue", "svelte"].includes(language)) {
    base.unshift({ source: String.raw`<\/?[A-Za-z][^>]*>`, cls: "tag" });
  }
  base.push(
    { source: String.raw`\b(?:true|false|null|undefined|None|True|False)\b`, cls: "literal" },
    { source: String.raw`\b\d+(?:\.\d+)?\b`, cls: "number" },
    { source: String.raw`\b[A-Za-z_$][\w$]*(?=\s*\()`, cls: "fn" },
  );
  const keywords = KEYWORDS[language];
  if (keywords?.length) {
    base.push({ source: `\\b(?:${keywords.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, cls: "keyword" });
  }
  base.push({ source: String.raw`[{}[\]();,.:+\-*/%=<>!&|?~^]+`, cls: "op" });
  return base;
}

export function highlightCode(code: string, language: string): string {
  if (!code) return "";
  if (code.length > 240_000) return escapeHtml(code);
  const rules = rulesFor(language);
  const master = new RegExp(rules.map((rule) => `(?:${rule.source})`).join("|"), "gm");
  let result = "";
  let last = 0;
  for (const match of code.matchAll(master)) {
    const index = match.index ?? 0;
    if (index > last) result += escapeHtml(code.slice(last, index));
    const token = match[0];
    const rule = rules.find((item) => new RegExp(`^(?:${item.source})$`, "m").test(token));
    result += rule ? `<span class="tok-${rule.cls}">${escapeHtml(token)}</span>` : escapeHtml(token);
    last = index + token.length;
  }
  return result + escapeHtml(code.slice(last));
}

function reindentLines(code: string, language: string): string {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  let depth = 0;
  const out: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) { out.push(""); continue; }
    if (/^[}\])]/.test(trimmed)) depth = Math.max(0, depth - 1);
    out.push("  ".repeat(depth) + trimmed);
    const opens = (trimmed.match(/[{[(]/g) || []).length;
    const closes = (trimmed.match(/[}\])]/g) || []).length;
    depth = Math.max(0, depth + opens - closes);
    if (language === "python" && /:\s*(?:#.*)?$/.test(trimmed)) depth += 1;
  }
  return out.join("\n");
}

function formatMarkup(code: string): string {
  const tokens = code.replace(/>\s*</g, "><").replace(/(<\/(?:div|section|main|table|tr|ul|ol|head|body|html|form|nav|header|footer|article|p|h[1-6])>)/gi, "$1\n").split(/(?=<)/);
  let depth = 0;
  const out: string[] = [];
  const voidTags = /^<(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i;
  for (const token of tokens) {
    const value = token.trim();
    if (!value) continue;
    if (/^<\//.test(value)) depth = Math.max(0, depth - 1);
    out.push("  ".repeat(depth) + value);
    if (/^<[^/!?][^>]*[^/]?>$/.test(value) && !voidTags.test(value)) depth += 1;
    if (/^<[^>]+>$/.test(value) && /^<\//.test(value)) { /* already reduced */ }
  }
  return out.join("\n");
}

export function formatCode(code: string, language: string): FormatResult {
  try {
    if (language === "json") {
      return { text: JSON.stringify(JSON.parse(code), null, 2) };
    }
    if (["html", "xml", "vue", "svelte"].includes(language)) {
      return { text: formatMarkup(code) };
    }
    if (language === "css" || language === "scss" || language === "less") {
      const compact = code.replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").replace(/\s*:\s*/g, ": ");
      const lines: string[] = [];
      let depth = 0;
      for (const part of compact.split(/(?<=[{};])/)) {
        const value = part.trim();
        if (!value) continue;
        if (value.startsWith("}")) depth = Math.max(0, depth - 1);
        lines.push("  ".repeat(depth) + value);
        if (value.endsWith("{")) depth += 1;
      }
      return { text: lines.join("\n") };
    }
    if (["javascript", "typescript", "tsx", "jsx", "java", "csharp", "c", "cpp", "go", "rust", "php", "sql", "shell", "powershell"].includes(language)) {
      return { text: reindentLines(code, language) };
    }
    if (language === "markdown") {
      return { text: code.split("\n").map((line) => line.replace(/[ \t]+$/, "")).join("\n") };
    }
    return { text: code.trimEnd(), error: "Chưa hỗ trợ làm đẹp tự động cho định dạng này." };
  } catch (err) {
    return { text: code, error: err instanceof Error ? err.message : String(err) };
  }
}