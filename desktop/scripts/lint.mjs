// Cầu nối chẩn đoán mã nguồn dùng đúng bộ parser của VS Code:
// TypeScript compiler, vscode-css-languageservice, parse5 (HTML5 parser).
// Đọc JSON {filename, code} từ stdin, trả {"errors":[{line,column,message}]}.
import fs from "node:fs";
import { createRequire } from "node:module";
import { parse as parseHtml } from "parse5";
import { getCSSLanguageService } from "vscode-css-languageservice";
import { TextDocument } from "vscode-languageserver-textdocument";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const MAX_ERRORS = 60;
const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
const OPTIONAL = new Set([
  "p", "li", "dt", "dd", "option", "optgroup", "thead", "tbody", "tfoot",
  "tr", "td", "th", "colgroup", "caption", "rt", "rp", "html", "head", "body",
]);
const IGNORED_HTML_CODES = new Set(["missing-doctype"]);

function pushError(errors, line, column, message, extra = {}) {
  if (errors.length >= MAX_ERRORS) return;
  const item = {
    line: Math.max(1, Number(line) || 1),
    column: Math.max(1, Number(column) || 1),
    message: String(message).slice(0, 260),
  };
  if (extra.endLine != null) item.endLine = Math.max(1, Number(extra.endLine) || item.line);
  if (extra.endColumn != null) item.endColumn = Math.max(1, Number(extra.endColumn) || item.column);
  if (extra.source) item.source = String(extra.source).slice(0, 40);
  if (extra.suggestion) item.suggestion = String(extra.suggestion).slice(0, 300);
  if (extra.fix) item.fix = extra.fix;
  errors.push(item);
}

function makeFix(title, line, column, endLine, endColumn, replacement) {
  return {
    title: String(title || "Sửa"),
    line: Math.max(1, Number(line) || 1),
    column: Math.max(1, Number(column) || 1),
    endLine: Math.max(1, Number(endLine) || Number(line) || 1),
    endColumn: Math.max(1, Number(endColumn) || Number(column) || 1),
    replacement: String(replacement ?? ""),
  };
}

function eofPosition(code) {
  const lines = code.split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function eofFix(title, code, replacement) {
  const pos = eofPosition(code);
  return makeFix(title, pos.line, pos.column, pos.line, pos.column, replacement);
}

const HTML_MESSAGES = {
  "end-tag-without-matching-open-element": "thẻ đóng không có thẻ mở tương ứng",
  "eof-in-tag": "thẻ chưa kết thúc bằng dấu >",
  "eof-in-comment": "chú thích chưa được đóng bằng -->",
  "eof-in-script-html-comment-like-text": "nội dung script chưa kết thúc",
  "missing-whitespace-between-attributes": "thiếu khoảng trắng giữa các thuộc tính",
  "missing-attribute-value": "thuộc tính thiếu giá trị",
  "duplicate-attribute": "thuộc tính bị lặp",
  "unexpected-character-in-attribute-name": "ký tự không hợp lệ trong tên thuộc tính",
  "unexpected-solidus-in-tag": "dấu / không hợp lệ trong thẻ",
  "abrupt-closing-of-empty-comment": "chú thích đóng không hợp lệ",
  "incorrectly-closed-comment": "chú thích đóng không đúng",
  "invalid-character-sequence-after-doctype-name": "sai cú pháp sau DOCTYPE",
};

function htmlErrorExtra(code, err) {
  const extra = {
    source: "HTML",
    endLine: err.endLine,
    endColumn: err.endCol,
  };
  if (err.code === "eof-in-tag") {
    extra.suggestion = "Thêm dấu > để kết thúc thẻ.";
    extra.fix = eofFix("Thêm dấu > vào cuối tệp", code, ">");
  } else if (err.code === "eof-in-comment") {
    extra.suggestion = "Thêm --> để đóng chú thích.";
    extra.fix = eofFix("Thêm --> vào cuối tệp", code, "-->");
  } else if (err.code === "end-tag-without-matching-open-element") {
    extra.suggestion = "Xóa thẻ đóng thừa hoặc thêm thẻ mở tương ứng.";
  } else if (err.code === "missing-attribute-value") {
    extra.suggestion = "Thêm giá trị cho thuộc tính, ví dụ ten=\"\".";
  } else {
    extra.suggestion = "Kiểm tra cú pháp thẻ HTML quanh vị trí này.";
  }
  return extra;
}

function lintTypeScript(name, code, errors) {
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  const compilerOptions = {
    allowJs: true,
    checkJs: false,
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ESNext,
    noEmit: true,
  };
  if (ext === ".tsx" || ext === ".jsx") {
    compilerOptions.jsx = ts.JsxEmit.Preserve;
  }
  const result = ts.transpileModule(code, {
    fileName: name,
    reportDiagnostics: true,
    compilerOptions,
  });
  for (const diagnostic of result.diagnostics || []) {
    if (diagnostic.category !== ts.DiagnosticCategory.Error) continue;
    const file = diagnostic.file;
    let line = 1;
    let column = 1;
    let endLine = 1;
    let endColumn = 1;
    if (file && typeof diagnostic.start === "number") {
      const pos = file.getLineAndCharacterOfPosition(diagnostic.start);
      line = pos.line + 1;
      column = pos.character + 1;
      endLine = line;
      endColumn = column;
      if (typeof diagnostic.length === "number") {
        const end = file.getLineAndCharacterOfPosition(diagnostic.start + diagnostic.length);
        endLine = end.line + 1;
        endColumn = end.character + 1;
      }
    }
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
    const lower = message.toLowerCase();
    const extra = { source: "TypeScript", endLine, endColumn };
    let replacement = "";
    if (lower.includes("'}' expected")) replacement = "}";
    else if (lower.includes("')' expected")) replacement = ")";
    else if (lower.includes("']' expected")) replacement = "]";
    else if (lower.includes("';' expected")) replacement = ";";
    if (replacement) {
      extra.suggestion = `Thêm '${replacement}' tại vị trí này.`;
      extra.fix = makeFix(`Thêm ${replacement}`, line, column, line, column, replacement);
    } else if (lower.includes("has no corresponding closing tag") || lower.includes("expected corresponding jsx closing tag")) {
      const tagMatch = /['"]([A-Za-z][\w.:-]*)['"]/.exec(message) || /<([A-Za-z][\w.:-]*)>/.exec(message);
      const tag = tagMatch ? tagMatch[1] : "";
      if (tag) {
        extra.suggestion = `Thêm </${tag}> để đóng thẻ JSX.`;
        const startOffset = typeof diagnostic.start === "number" ? diagnostic.start : 0;
        const nextClose = code.indexOf("</", startOffset + 1);
        const targetOffset = nextClose >= 0 ? nextClose : code.length;
        const before = code.slice(0, targetOffset);
        const lastNewline = before.lastIndexOf("\n");
        const fixLine = before.split("\n").length;
        const fixColumn = targetOffset - lastNewline;
        extra.fix = makeFix(`Thêm </${tag}>`, fixLine, fixColumn, fixLine, fixColumn, `</${tag}>`);
      } else {
        extra.suggestion = "Thiếu thẻ đóng JSX tương ứng.";
      }
    } else if (lower.includes("unterminated string literal")) {
      extra.suggestion = "Chuỗi chưa được đóng bằng dấu nháy.";
      const offset = typeof diagnostic.start === "number" ? diagnostic.start : 0;
      const quote = ["'", '"', "`"].includes(code[offset]) ? code[offset] : '"';
      const newline = code.indexOf("\n", offset);
      const endOffset = newline >= 0 ? newline : code.length;
      const before = code.slice(0, endOffset);
      const lastNewline = before.lastIndexOf("\n");
      const fixLine = before.split("\n").length;
      const fixColumn = endOffset - lastNewline;
      extra.fix = makeFix(`Đóng chuỗi ${quote}`, fixLine, fixColumn, fixLine, fixColumn, quote);
    } else if (lower.includes("identifier expected") || lower.includes("unexpected token")) {
      extra.suggestion = "Kiểm tra ký tự hoặc từ khóa quanh vị trí này.";
    }
    pushError(errors, line, column, `TypeScript: ${message}`, extra);
  }
}

function walkHtml(node, errors, code) {
  if (!node || typeof node !== "object") return;
  const tag = node.tagName;
  if (tag && node.sourceCodeLocation?.startTag && !node.sourceCodeLocation.endTag) {
    const name = String(tag).toLowerCase();
    if (!VOID.has(name) && !OPTIONAL.has(name)) {
      const loc = node.sourceCodeLocation.startTag;
      pushError(
        errors,
        loc.startLine,
        loc.startCol,
        `Thẻ <${name}> chưa được đóng.`,
        {
          source: "HTML",
          endLine: loc.endLine,
          endColumn: loc.endCol,
          suggestion: `Thêm </${name}> để đóng thẻ.`,
          fix: eofFix(`Thêm </${name}> vào cuối tệp`, code, `</${name}>`),
        },
      );
    }
  }
  for (const child of node.childNodes || []) walkHtml(child, errors, code);
  if (node.content) walkHtml(node.content, errors, code);
}

function walkElements(node, visit) {
  if (!node || typeof node !== "object") return;
  if (node.tagName) visit(node);
  for (const child of node.childNodes || []) walkElements(child, visit);
  if (node.content) walkElements(node.content, visit);
}

function embeddedLints(document, errors) {
  walkElements(document, (node) => {
    const tag = String(node.tagName || "").toLowerCase();
    if (tag !== "script" && tag !== "style") return;
    const start = node.sourceCodeLocation?.startTag;
    if (!start) return;
    const textNode = (node.childNodes || []).find((child) => child.nodeName === "#text");
    const text = String(textNode?.value || "");
    if (!text.trim()) return;
    const loc = textNode?.sourceCodeLocation;
    const baseLine = Number(loc?.startLine || start.endLine || start.startLine || 1);
    const baseCol = Number(loc?.startCol || 1);
    const attrs = node.attrs || [];
    const type = String(attrs.find((a) => a.name === "type")?.value || "").toLowerCase();
    const sub = [];
    if (tag === "style") {
      lintCss("inline.css", text, sub);
    } else if (type.includes("json")) {
      try {
        JSON.parse(text);
      } catch (err) {
        const message = String(err?.message || err);
        const match = /position\s+(\d+)/i.exec(message);
        const position = match ? Number(match[1]) : 0;
        const before = text.slice(0, position);
        const nl = String.fromCharCode(10);
        pushError(sub, before.split(nl).length, position - before.lastIndexOf(nl), `JSON: ${message}`);
      }
    } else if (!type || type.includes("javascript") || type.includes("ecmascript") || type === "module") {
      lintTypeScript(type === "module" ? "inline.mjs" : "inline.js", text, sub);
    }
    for (const item of sub) {
      const itemEndLine = item.endLine || item.line;
      pushError(
        errors,
        baseLine + item.line - 1,
        item.line === 1 ? baseCol + item.column - 1 : item.column,
        `[<${tag}>] ${item.message}`,
        {
          source: "HTML <" + tag + ">" + (item.source ? " " + item.source : ""),
          endLine: baseLine + itemEndLine - 1,
          endColumn: itemEndLine === 1
            ? baseCol + (item.endColumn || item.column) - 1
            : (item.endColumn || item.column),
          suggestion: item.suggestion,
        },
      );
    }
  });
}

function lintHtml(code, errors) {
  const parseErrors = [];
  let document;
  try {
    document = parseHtml(code, {
      sourceCodeLocationInfo: true,
      onParseError: (err) => parseErrors.push(err),
    });
  } catch (err) {
    pushError(errors, 1, 1, `HTML: ${err?.message || err}`);
    return;
  }
  for (const err of parseErrors) {
    if (IGNORED_HTML_CODES.has(err.code)) continue;
    const detail = HTML_MESSAGES[err.code] || "cú pháp thẻ không hợp lệ";
    pushError(
      errors,
      err.startLine,
      err.startCol,
      `HTML (${err.code}): ${detail}`,
      htmlErrorExtra(code, err),
    );
  }
  walkHtml(document, errors, code);
  embeddedLints(document, errors);
}

function lintCss(name, code, errors) {
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  const languageId = ext === ".scss" ? "scss" : ext === ".less" ? "less" : "css";
  const service = getCSSLanguageService({});
  const doc = TextDocument.create(`file:///vvc${ext || ".css"}`, languageId, 1, code);
  const stylesheet = service.parseStylesheet(doc);
  for (const diagnostic of service.doValidation(doc, stylesheet) || []) {
    if (diagnostic.severity !== 1) continue; // Error only
    const line = diagnostic.range.start.line + 1;
    const column = diagnostic.range.start.character + 1;
    const endLine = diagnostic.range.end.line + 1;
    const endColumn = diagnostic.range.end.character + 1;
    const message = String(diagnostic.message);
    const lower = message.toLowerCase();
    const extra = { source: "CSS", endLine, endColumn };
    if (lower.includes("semi-colon") || lower.includes("semicolon")) {
      const lineText = code.split("\n")[line - 1] || "";
      const charAt = lineText[column - 1] || "";
      extra.suggestion = "Thêm dấu ; để kết thúc khai báo trước đó.";
      // Chỉ tự chèn khi lỗi nằm đúng dấu : của một thuộc tính; khi đó chèn ;
      // vào đầu tên thuộc tính để không tạo ra "margin;: 0".
      if (charAt === ":") {
        let index = column - 2;
        while (index >= 0 && /\s/.test(lineText[index])) index -= 1;
        while (index >= 0 && /[\w-]/.test(lineText[index])) index -= 1;
        const insertColumn = index + 2;
        extra.suggestion = "Thêm dấu ; trước khai báo này.";
        extra.fix = makeFix("Thêm dấu ;", line, insertColumn, line, insertColumn, ";");
      }
    } else if (lower.includes("colon expected")) {
      extra.suggestion = "Thêm dấu : giữa thuộc tính và giá trị.";
    } else if (lower.includes("curly") || lower.includes("'}' expected") || lower.includes("} expected")) {
      extra.suggestion = "Thêm dấu } để đóng khối.";
      extra.fix = makeFix("Thêm dấu }", endLine, endColumn, endLine, endColumn, "}");
    } else {
      extra.suggestion = "Kiểm tra cú pháp CSS quanh vị trí này.";
    }
    pushError(errors, line, column, `CSS: ${message}`, extra);
  }
}

const input = fs.readFileSync(0, "utf8");
let payload;
try {
  payload = JSON.parse(input);
} catch {
  process.stdout.write(JSON.stringify({ errors: [] }));
  process.exit(0);
}

const name = String(payload.filename || "");
const code = String(payload.code || "");
const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
const errors = [];

try {
  if ([".html", ".htm", ".svg", ".vue", ".svelte"].includes(ext)) {
    lintHtml(code, errors);
  } else if ([".css", ".scss", ".less"].includes(ext)) {
    lintCss(name, code, errors);
  } else if ([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"].includes(ext)) {
    lintTypeScript(name, code, errors);
  } else if (ext === ".json") {
    try {
      JSON.parse(code);
    } catch (err) {
      const message = String(err?.message || err);
      const match = /position\s+(\d+)/i.exec(message);
      const position = match ? Number(match[1]) : 0;
      const before = code.slice(0, position);
      pushError(
        errors,
        before.split("\n").length,
        position - before.lastIndexOf("\n"),
        `JSON: ${message}`,
      );
    }
  }
} catch (err) {
  pushError(errors, 1, 1, `Lint: ${err?.message || err}`);
}

process.stdout.write(JSON.stringify({ errors }));
