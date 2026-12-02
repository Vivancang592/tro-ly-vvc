import { ensureSidecar } from "./bridge";

export interface NetworkAdapter {
  name: string;
  description: string;
  status: string;
  speed: string;
  vpn: boolean;
}

export interface NetworkCheck {
  ok: boolean;
  checked_at: string;
  public_ip: {
    ok: boolean;
    ip?: string;
    country?: string;
    country_code?: string;
    city?: string;
    isp?: string;
    asn?: string;
    source?: string;
    error?: string;
  };
  dns_servers: string[];
  adapters: NetworkAdapter[];
  vpn_adapters: NetworkAdapter[];
  vpn_processes: string[];
  system_proxy: { enabled: boolean; server: string };
  vpn_mode: string;
  vpn_active: boolean;
  wifi: { ok: boolean; ssid: string; authentication: string; signal: string; open: boolean };
  warnings: string[];
  ping_hosts: string[];
  vpn_url: string;
  note: string;
}

export interface PingResult {
  ok: boolean;
  host: string;
  port?: number;
  ms?: number;
  error?: string;
}

async function call<T>(path: string): Promise<T> {
  const info = await ensureSidecar();
  const res = await fetch(`http://127.0.0.1:${info.port}${path}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(30000),
  });
  const raw = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    // Giữ raw để báo lỗi.
  }
  if (!res.ok || data.ok === false) {
    throw new Error(String(data.message || raw || `Máy chủ cục bộ trả HTTP ${res.status}.`));
  }
  return data as T;
}

export const getNetworkCheck = () => call<NetworkCheck>("/network/check");
export const pingNetworkHost = (host: string) => call<PingResult>(`/network/ping?host=${encodeURIComponent(host)}`);
