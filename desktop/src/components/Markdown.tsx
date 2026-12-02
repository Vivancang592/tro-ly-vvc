import type { MouseEvent } from "react";
import { copyText } from "../lib/window";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

const LANGUAGES = new Set([
  "text", "plaintext", "shell", "sh", "bash", "zsh", "powershell", "ps1", "cmd", "bat",
  "python", "py", "javascript", "js", "typescript", "ts", "tsx", "jsx", "json",
  "html", "css", "scss", "xml", "yaml", "yml", "sql", "java", "c", "cpp", "csharp",
  "go", "rust", "php", "ruby", "swift", "kotlin", "dockerfile", "markdown", "md",
  "ini", "toml", "diff",
]);

function codeBlock(part: string): string {
  let body = part.replace(/^\r?\n/, "");
  let language = "";
  const newline = body.indexOf("\n");
  const firstLine = newline >= 0 ? body.slice(0, newline).trim().toLowerCase() : "";
  if (newline >= 0 && LANGUAGES.has(firstLine)) {
    language = firstLine;
    body = body.slice(newline + 1);
  }
  return (
    '<div class="code-block">' +
    '<div class="code-head">' +
    `<span class="code-lang">${esc(language || "code")}</span>` +
    '<button type="button" class="code-copy" title="Sao chép" aria-label="Sao chép">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
    "</button>" +
    "</div>" +
    `<pre><code>${esc(body.replace(/\n$/, ""))}</code></pre>` +
    "</div>"
  );
}

function renderMarkdown(src: string): string {
  return src
    .split("```")
    .map((part, i) => {
      if (i % 2 === 1) return codeBlock(part);
      return esc(part.replace(/\n{3,}/g, "\n\n"))
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .split(/(<code>[\s\S]*?<\/code>)/)
        .map((seg, k) =>
          k % 2 === 1
            ? seg
            : seg
                .replace(/^#{1,6}[ \t]+(.+)$/gm, "<strong>$1</strong>")
                .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
                .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
                .replace(/\n/g, "<br>"),
        )
        .join("");
    })
    .join("");
}

export default function Markdown({ text }: { text: string }) {
  const copyCode = async (event: MouseEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(".code-copy");
    if (!button) return;
    const block = button.closest(".code-block");
    const code = block?.querySelector("code");
    if (!code) return;
    const original = button.innerHTML;
    const originalTitle = button.title;
    try {
      await copyText(code.textContent || "");
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
      button.title = "Đã sao chép";
      button.classList.add("copied");
    } catch {
      button.title = "Không sao chép được";
      button.classList.add("failed");
    }
    window.setTimeout(() => {
      button.innerHTML = original;
      button.title = originalTitle;
      button.classList.remove("copied", "failed");
    }, 1600);
  };

  return <div className="md" onClick={(event) => void copyCode(event)} dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}