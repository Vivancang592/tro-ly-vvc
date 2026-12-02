import { useEffect, useMemo, useRef, useState } from "react";
import { detectLanguageInfo, highlightCode } from "../lib/codeUtils";

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  fileName: string;
  readOnly?: boolean;
  onCursorChange?: (cursor: { line: number; column: number }) => void;
  onBeautify?: () => void;
}

export default function CodeEditor({
  value,
  onChange,
  fileName,
  readOnly = false,
  onCursorChange,
  onBeautify,
}: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });

  const detection = useMemo(() => detectLanguageInfo(fileName, value), [fileName, value]);
  const language = detection.language;
  const highlighted = useMemo(() => highlightCode(value, language), [value, language]);
  const lineCount = Math.max(1, value.split("\n").length);
  const numberWidth = Math.max(2, String(lineCount).length);

  useEffect(() => {
    setCursor({ line: 1, column: 1 });
    onCursorChange?.({ line: 1, column: 1 });
  }, [fileName, onCursorChange]);

  const updateCursor = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const position = textarea.selectionStart;
    const before = value.slice(0, position);
    const line = before.split("\n").length;
    const column = position - before.lastIndexOf("\n");
    setCursor({ line, column });
    onCursorChange?.({ line, column });
  };

  const replaceSelection = (text: string, selectOffset?: number) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const next = value.slice(0, start) + text + value.slice(end);
    onChange(next);
    const position = start + (selectOffset ?? text.length);
    window.requestAnimationFrame(() => {
      textarea.selectionStart = textarea.selectionEnd = position;
      updateCursor();
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Tab") {
      event.preventDefault();
      if (event.shiftKey) {
        const textarea = textareaRef.current;
        if (!textarea) return;
        const start = textarea.selectionStart;
        const lineStart = value.lastIndexOf("\n", start - 1) + 1;
        const prefix = value.slice(lineStart, start);
        const remove = prefix.match(/ {1,2}$/);
        if (remove) {
          const next = value.slice(0, start - remove[0].length) + value.slice(start);
          onChange(next);
          window.requestAnimationFrame(() => {
            textarea.selectionStart = textarea.selectionEnd = start - remove[0].length;
            updateCursor();
          });
        }
        return;
      }
      replaceSelection("  ");
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const textarea = textareaRef.current;
      if (!textarea) return;
      const start = textarea.selectionStart;
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      const line = value.slice(lineStart, start);
      const indent = (line.match(/^[ \t]*/) || [""])[0];
      const trimmed = line.trimEnd();
      const extra = /[{[(:\[]$/.test(trimmed) ? "  " : "";
      replaceSelection("\n" + indent + extra);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      onBeautify?.();
    }
  };

  const syncScroll = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (preRef.current) {
      preRef.current.scrollTop = textarea.scrollTop;
      preRef.current.scrollLeft = textarea.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = textarea.scrollTop;
  };

  return (
    <div className="code-editor">
      <div className="code-body">
        <div ref={gutterRef} className="code-gutter" aria-hidden="true">
          <div className="code-gutter-inner" style={{ width: `${numberWidth}ch` }}>
            {Array.from({ length: lineCount }, (_, index) => (
              <div key={index} className={index + 1 === cursor.line ? "active" : ""}>{index + 1}</div>
            ))}
          </div>
        </div>
        <div className="code-canvas">
          <pre ref={preRef} className="code-highlight" aria-hidden="true">
            <code dangerouslySetInnerHTML={{ __html: highlighted + (value.endsWith("\n") ? " " : "") }} />
          </pre>
          <textarea
            ref={textareaRef}
            className="code-input"
            value={value}
            readOnly={readOnly}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label={`Mã nguồn ${fileName}`}
            onChange={(event) => {
              onChange(event.target.value);
              window.requestAnimationFrame(updateCursor);
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={updateCursor}
            onClick={updateCursor}
            onSelect={updateCursor}
            onScroll={syncScroll}
          />
        </div>
      </div>
    </div>
  );
}
