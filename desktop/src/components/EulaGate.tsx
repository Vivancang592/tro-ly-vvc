import { useEffect, useState, type ReactNode } from "react";
import { expandWindow } from "../lib/window";

const EULA_KEY = "vvc-eula-1.1";

export default function EulaGate({ children }: { children: ReactNode }) {
  const [accepted, setAccepted] = useState(() => {
    try {
      return localStorage.getItem(EULA_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [checked, setChecked] = useState(false);
  const [text, setText] = useState("Đang tải Thỏa thuận cấp quyền sử dụng…");

  // Cửa sổ khởi tạo là bong bóng 88x88. Khi EULA đang chặn App,
  // App chưa mount nên không tự mở rộng; phải mở rộng tại đây.
  useEffect(() => {
    if (!accepted) {
      void expandWindow().catch(() => undefined);
    }
  }, [accepted]);

  useEffect(() => {
    if (accepted) return;
    const html = document.documentElement;
    const body = document.body;
    const oldHtml = html.style.background;
    const oldBody = body.style.background;
    html.style.background = "transparent";
    body.style.background = "transparent";
    return () => {
      html.style.background = oldHtml;
      body.style.background = oldBody;
    };
  }, [accepted]);

  useEffect(() => {
    if (accepted) return;
    void fetch("/eula.txt", { cache: "no-store" })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error("Không tải được EULA."))))
      .then((body) => setText(body))
      .catch(() => setText("Không tải được toàn văn EULA. Vui lòng mở tệp EULA.md trong thư mục cài đặt."));
  }, [accepted]);

  if (accepted) return <>{children}</>;

  const accept = () => {
    if (!checked) return;
    try {
      localStorage.setItem(EULA_KEY, "1");
    } catch {
      // Vẫn cho dùng trong phiên này nếu localStorage bị chặn.
    }
    setAccepted(true);
  };

  return (
    <div className="eula-gate" role="dialog" aria-modal="true" aria-labelledby="eula-title">
      <div className="eula-card">
        <span className="eula-badge">LẦN ĐẦU SỬ DỤNG</span>
        <h1 id="eula-title">Thỏa thuận cấp quyền sử dụng</h1>
        <p className="eula-lead">
          Trợ Lý Vvc Desktop · EULA phiên bản 1.1 · ngày hiệu lực 02/12/2026. Vui lòng đọc và đồng ý trước khi dùng app.
        </p>
        <pre className="eula-text">{text}</pre>
        <label className="eula-check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>Tôi đã đọc và đồng ý với EULA, Điều khoản dịch vụ và Chính sách riêng tư.</span>
        </label>
        <div className="eula-actions">
          <button type="button" className="btn primary" disabled={!checked} onClick={accept}>
            Đồng ý và tiếp tục
          </button>
          <button type="button" className="btn" onClick={() => window.close()}>
            Không đồng ý
          </button>
        </div>
      </div>
    </div>
  );
}
