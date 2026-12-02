"""Kiểm tra mạng/VPN cục bộ, không gửi dữ liệu duyệt web.

Chỉ gọi dịch vụ IP công khai khi người dùng bấm kiểm tra.
"""
from __future__ import annotations

import json
import re
import socket
import subprocess
import time
from datetime import datetime, timezone
from typing import Any

import requests

VPN_HOSTS = ["vpn2s.linksub24h.com", "linksub24h.com"]
PING_HOSTS = ["vpn2s.linksub24h.com", "linksub24h.com", "1.1.1.1", "8.8.8.8"]
VPN_WORDS = ("vpn", "wireguard", "openvpn", "wintun", "tap-", "tap ", "tun", "tailscale", "zerotier", "karing", "sing-box", "singtun", "clash", "mihomo", "xray", "v2ray", "hiddify", "proxy")
VPN_PROCESS_WORDS = ("karing", "sing-box", "singtun", "clash", "mihomo", "xray", "v2ray", "hiddify", "wireguard", "openvpn", "tailscale", "zerotier")


def _run(args: list[str], timeout: float = 6) -> str:
    try:
        kwargs: dict[str, Any] = {}
        if os.name == "nt":
            # Ẩn hoàn toàn cửa sổ PowerShell/netsh khi app chạy nền.
            kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
            startup = subprocess.STARTUPINFO()
            startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            startup.wShowWindow = 0  # SW_HIDE
            kwargs["startupinfo"] = startup
        result = subprocess.run(
            args, capture_output=True, text=True, timeout=timeout,
            errors="replace", **kwargs,
        )
        return (result.stdout or "") + ((chr(10) + result.stderr) if result.stderr else "")
    except Exception:
        return ""


def public_ip() -> dict[str, Any]:
    """Lấy IP/ISP qua HTTPS; không dùng key model của người dùng."""
    try:
        res = requests.get(
            "https://ipwho.is/",
            timeout=7,
            headers={"User-Agent": "TroLyVvc-NetworkCheck/1.0"},
        )
        data = res.json()
        if data.get("success"):
            connection = data.get("connection") or {}
            return {
                "ok": True,
                "ip": data.get("ip") or "",
                "country": data.get("country") or "",
                "country_code": data.get("country_code") or "",
                "city": data.get("city") or "",
                "isp": connection.get("isp") or connection.get("org") or "",
                "asn": connection.get("asn") or "",
                "source": "ipwho.is",
            }
    except Exception as exc:
        first_error = str(exc)
    else:
        first_error = "ipwho.is không trả dữ liệu."
    try:
        res = requests.get("https://api.ipify.org?format=json", timeout=7, headers={"User-Agent": "TroLyVvc-NetworkCheck/1.0"})
        ip = str((res.json() or {}).get("ip") or "")
        if ip:
            return {"ok": True, "ip": ip, "country": "", "country_code": "", "city": "", "isp": "", "asn": "", "source": "ipify.org"}
    except Exception as exc:
        first_error += f" / ipify: {exc}"
    return {"ok": False, "error": first_error}


def dns_servers() -> list[str]:
    text = _run([
        "powershell", "-NoProfile", "-Command",
        "Get-DnsClientServerAddress -AddressFamily IPv4 | "
        "Where-Object { $_.ServerAddresses } | "
        "ForEach-Object { $_.ServerAddresses } | Sort-Object -Unique",
    ], timeout=7)
    values = []
    for line in text.splitlines():
        line = line.strip()
        if re.fullmatch(r"(?:\d{1,3}\.){3}\d{1,3}", line) and line not in values:
            values.append(line)
    if values:
        return values
    # Fallback cho máy không có PowerShell/Get-DnsClientServerAddress.
    text = _run(["ipconfig", "/all"], timeout=6)
    for line in text.splitlines():
        if "dns servers" in line.lower() or "dns server" in line.lower():
            for ip in re.findall(r"(?:\d{1,3}\.){3}\d{1,3}", line):
                if ip not in values:
                    values.append(ip)
    return values


def adapters() -> list[dict[str, str]]:
    text = _run([
        "powershell", "-NoProfile", "-Command",
        "Get-NetAdapter | Select-Object Name,InterfaceDescription,Status,LinkSpeed | ConvertTo-Json -Compress",
    ], timeout=7)
    items: list[dict[str, Any]] = []
    try:
        parsed = json.loads(text.strip() or "[]")
        if isinstance(parsed, dict):
            parsed = [parsed]
        if isinstance(parsed, list):
            items = [x for x in parsed if isinstance(x, dict)]
    except Exception:
        items = []
    out = []
    for item in items:
        name = str(item.get("Name") or "")
        desc = str(item.get("InterfaceDescription") or "")
        status = str(item.get("Status") or "")
        speed = str(item.get("LinkSpeed") or "")
        if name or desc:
            out.append({
                "name": name,
                "description": desc,
                "status": status,
                "speed": speed,
                "vpn": any(word in (name + " " + desc).lower() for word in VPN_WORDS),
            })
    return out


def wifi() -> dict[str, Any]:
    text = _run(["netsh", "wlan", "show", "interfaces"], timeout=6)
    ssid = ""
    auth = ""
    signal = ""
    for line in text.splitlines():
        clean = line.strip()
        if re.match(r"^SSID\s*:", clean, re.I):
            ssid = clean.split(":", 1)[1].strip()
        elif re.match(r"^(Authentication|Xác thực)\s*:", clean, re.I):
            auth = clean.split(":", 1)[1].strip()
        elif re.match(r"^(Signal|Tín hiệu)\s*:", clean, re.I):
            signal = clean.split(":", 1)[1].strip()
    lowered = auth.lower()
    open_network = bool(ssid) and (
        "open" in lowered or "none" in lowered or "mở" in lowered or "không" in lowered
    )
    return {"ok": bool(ssid), "ssid": ssid, "authentication": auth, "signal": signal, "open": open_network}


def vpn_processes() -> list[str]:
    text = _run([
        "powershell", "-NoProfile", "-Command",
        "Get-Process | Where-Object { $_.ProcessName -match 'karing|sing-box|singtun|clash|mihomo|xray|v2ray|hiddify|wireguard|openvpn|tailscale|zerotier' } | "
        "Select-Object -ExpandProperty ProcessName | Sort-Object -Unique",
    ], timeout=7)
    found = []
    for line in text.splitlines():
        name = line.strip()
        if name and name.lower() not in [x.lower() for x in found]:
            found.append(name)
    return found


def system_proxy() -> dict[str, Any]:
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Internet Settings") as key:
            enabled = int(winreg.QueryValueEx(key, "ProxyEnable")[0] or 0) == 1
            server = str(winreg.QueryValueEx(key, "ProxyServer")[0] or "")
        return {"enabled": enabled, "server": server}
    except Exception:
        return {"enabled": False, "server": ""}


def ping_tcp(host: str, port: int = 443) -> dict[str, Any]:
    if host not in PING_HOSTS:
        return {"ok": False, "host": host, "error": "Host không nằm trong danh sách kiểm tra."}
    start = time.perf_counter()
    try:
        with socket.create_connection((host, port), timeout=5):
            pass
        ms = round((time.perf_counter() - start) * 1000)
        return {"ok": True, "host": host, "port": port, "ms": ms}
    except Exception as exc:
        return {"ok": False, "host": host, "port": port, "error": str(exc)}


def check() -> dict[str, Any]:
    ip = public_ip()
    dns = dns_servers()
    adapters_list = adapters()
    wifi_info = wifi()
    vpn_adapters = [a for a in adapters_list if a.get("vpn")]
    vpn_procs = vpn_processes()
    proxy = system_proxy()
    proxy_active = bool(proxy.get("enabled") and proxy.get("server"))
    vpn_active = bool(vpn_adapters or vpn_procs or proxy_active)
    vpn_mode = "adapter" if vpn_adapters else ("app_proxy" if (vpn_procs or proxy_active) else "none")
    warnings: list[str] = []
    if wifi_info.get("open"):
        warnings.append("Wi-Fi đang mở/không mật khẩu. Nên dùng VPN trước khi đăng nhập.")
    if not vpn_active:
        warnings.append("Không thấy adapter, ứng dụng VPN hoặc proxy hệ thống đang hoạt động. IP công khai có thể đang lộ.")
    if not dns:
        warnings.append("Không đọc được DNS đang dùng; nên kiểm tra thủ công.")
    return {
        "ok": True,
        "checked_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "public_ip": ip,
        "dns_servers": dns,
        "adapters": adapters_list,
        "vpn_adapters": vpn_adapters,
        "vpn_processes": vpn_procs,
        "system_proxy": proxy,
        "vpn_mode": vpn_mode,
        "vpn_active": vpn_active,
        "wifi": wifi_info,
        "warnings": warnings,
        "ping_hosts": PING_HOSTS,
        "vpn_url": "https://vpn2s.linksub24h.com/",
        "note": "Kiểm tra IP/DNS/Adapter cục bộ. Không gửi lịch sử duyệt web hay khóa API.",
    }
