import { useState } from "react";
import { getNetworkCheck, pingNetworkHost, type NetworkCheck, type PingResult } from "../lib/network";

const VPN_URL = "https://vpn2s.linksub24h.com/?utm_source=trolyvvc&utm_medium=app&utm_campaign=network_check";
const LAST_KEY = "vvc-network-last";

type WebRtcResult = { ok: boolean; candidates: string[]; error?: string };

function isPrivateIp(value: string): boolean {
  return /^(10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|fe80:|fc|fd)/i.test(value);
}

async function checkWebRtc(): Promise<WebRtcResult> {
  if (typeof RTCPeerConnection === "undefined") {
    return { ok: false, candidates: [], error: "WebView không hỗ trợ WebRTC." };
  }
  const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
  const candidates = new Set<string>();
  try {
    pc.createDataChannel("vvc-network-check");
    pc.onicecandidate = (event) => {
      const raw = event.candidate?.candidate || "";
      const matches = raw.match(/(?:\d{1,3}\.){3}\d{1,3}|(?:[a-f0-9]{1,4}:){2,}[a-f0-9:]+/gi) || [];
      for (const item of matches) candidates.add(item);
    };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((resolve) => setTimeout(resolve, 3500));
    return { ok: true, candidates: Array.from(candidates) };
  } catch (err) {
    return { ok: false, candidates: Array.from(candidates), error: err instanceof Error ? err.message : String(err) };
  } finally {
    pc.close();
  }
}

function ago(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("vi-VN");
}

export default function NetworkPanel({ onOpenExternal }: { onOpenExternal: (url: string) => Promise<void> | void }) {
  const [data, setData] = useState<NetworkCheck | null>(null);
  const [previous, setPrevious] = useState<NetworkCheck | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(LAST_KEY) || "null") as NetworkCheck | null;
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [webrtc, setWebrtc] = useState<WebRtcResult | null>(null);
  const [pings, setPings] = useState<Record<string, PingResult>>({});
  const [detailsOpen, setDetailsOpen] = useState(false);

  const openWeb = (url: string) => {
    setError("");
    void Promise.resolve(onOpenExternal(url)).catch((err) => {
      setError(err instanceof Error ? err.message : String(err));
    });
  };

  const runCheck = async () => {
    setBusy(true);
    setError("");
    try {
      const current = await getNetworkCheck();
      setPrevious(data);
      setData(current);
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify(current));
      } catch {
        // Không chặn nếu localStorage bị tắt.
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runPing = async (host: string) => {
    setPings((old) => ({ ...old, [host]: { ok: false, host, error: "Đang kiểm tra…" } }));
    try {
      const result = await pingNetworkHost(host);
      setPings((old) => ({ ...old, [host]: result }));
    } catch (err) {
      setPings((old) => ({ ...old, [host]: { ok: false, host, error: err instanceof Error ? err.message : String(err) } }));
    }
  };

  const publicIp = data?.public_ip?.ip || "";
  const vpnProcesses = data?.vpn_processes || [];
  const proxy = data?.system_proxy || { enabled: false, server: "" };
  const vpnAdapters = data?.vpn_adapters || [];
  const externalCandidates = (webrtc?.candidates || []).filter((ip) => !isPrivateIp(ip));
  const webrtcLeak = Boolean(publicIp && externalCandidates.some((ip) => ip !== publicIp));
  const ipChanged = Boolean(previous?.public_ip?.ip && publicIp && previous.public_ip.ip !== publicIp);
  const vpnLabel = vpnAdapters.length
    ? vpnAdapters.map((a) => a.name || a.description).join(", ")
    : vpnProcesses.length
      ? vpnProcesses.join(", ")
      : proxy.enabled && proxy.server
        ? `Proxy ${proxy.server}`
        : "Không thấy";

  return (
    <>
      <div className="settings-row">
        <div className="settings-actions network-top-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void runCheck()}>
            {busy ? "Đang kiểm tra…" : "Kiểm tra mạng"}
          </button>
          <button type="button" className="btn" onClick={() => openWeb(VPN_URL)}>Mở VPN2S</button>
        </div>
      </div>

      {error && <p className="hint" style={{ color: "#b91c1c" }}>{error}</p>}

      {data && (
        <>
          <div className="settings-row">
            <div>
              <p className="hint">
                IP: <code>{publicIp || "Không đọc được"}</code>
                {data.public_ip?.isp ? <> · <strong>{data.public_ip.isp}</strong></> : null}
                {data.public_ip?.country ? <> · {data.public_ip.country}</> : null}
              </p>
              <p className="hint">
                VPN: <strong>{vpnLabel}</strong>
                {data.wifi?.ssid ? <> · Wi-Fi: <strong>{data.wifi.ssid}</strong></> : null}
              </p>
              <p className="hint">Kiểm tra lúc: {ago(data.checked_at)}</p>
            </div>
            <div className="settings-actions">
              <span className="badge">{data.vpn_active ? "VPN đang bật" : "Chưa thấy VPN"}</span>
            </div>
          </div>

          {data.warnings.length > 0 && (
            <div className="notice">
              {data.warnings.map((warning) => <div key={warning}>• {warning}</div>)}
            </div>
          )}

          {ipChanged && (
            <div className="notice">
              IP đã đổi: <code>{previous?.public_ip?.ip}</code> → <code>{publicIp}</code>.
            </div>
          )}

          <div className="settings-row">
            <div style={{ flex: "1 1 100%" }}>
              <button
                type="button"
                className="link network-details-toggle"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((open) => !open)}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, textDecoration: "none" }}
              >
                <span>Chi tiết kỹ thuật</span>
                <svg
                  aria-hidden="true"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  style={{ transform: detailsOpen ? "rotate(180deg)" : "none", transition: "transform .15s ease" }}
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              {detailsOpen && (
                <div className="settings-row" style={{ marginTop: 8 }}>
                  <div>
                    <p className="hint">DNS: <code>{(data.dns_servers || []).join(" · ") || "Không đọc được"}</code></p>
                    {webrtc && (
                      <p className="hint">
                        WebRTC: {webrtc.ok ? (webrtc.candidates.length ? webrtc.candidates.join(" · ") : "Không thấy candidate") : webrtc.error}
                        {webrtcLeak && <><br /><strong style={{ color: "#b91c1c" }}>Có thể lộ IP qua WebRTC.</strong></>}
                      </p>
                    )}
                    <p className="hint">
                      Ping: {Object.values(pings).length
                        ? Object.values(pings).map((ping) => `${ping.host}: ${ping.error ? ping.error : `${ping.ms} ms`}`).join(" · ")
                        : "chưa kiểm tra"}
                    </p>
                  </div>
                  <div className="settings-actions">
                    <button type="button" className="btn small" onClick={() => void checkWebRtc().then(setWebrtc)}>WebRTC</button>
                    {(data.ping_hosts || []).slice(0, 2).map((host) => (
                      <button key={host} type="button" className="btn small" onClick={() => void runPing(host)}>{host}</button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

        </>
      )}

      <div className="settings-row">
        <div>
          <strong>Hướng dẫn kết nối VPN2S</strong>
          <p className="hint">
            Đăng nhập VPN2S → mua gói → tải Karing → lấy link/QR trong tài khoản → import vào Karing → kết nối.
          </p>
        </div>
        <div className="settings-actions">
          <button type="button" className="btn small" onClick={() => openWeb("https://vpn2s.linksub24h.com/download")}>Kho ứng dụng</button>
          <button type="button" className="btn small" onClick={() => openWeb("https://vpn2s.linksub24h.com/faq")}>Hướng dẫn</button>
        </div>
      </div>
    </>
  );
}
