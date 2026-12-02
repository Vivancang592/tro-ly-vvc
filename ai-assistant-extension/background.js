importScripts("connector.js");

// Service worker: mở thanh bên và giữ connector luôn thức bằng alarm (MV3 có thể tạm dừng worker).

// Bấm icon extension trên thanh công cụ -> mở thanh bên
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(() => {});

// Phím tắt Alt+J -> mở thanh bên của cửa sổ hiện tại
// (phải gọi open() ngay trong sự kiện để còn "cử chỉ người dùng", nên không await gì trước đó)
chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== "toggle-assistant" || !tab) return;
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
});

// Giữ service worker thức định kỳ để vòng long-poll của connector được khởi động lại.
chrome.alarms.create("vvc-keepalive", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "vvc-keepalive") {
    chrome.runtime.getPlatformInfo(() => {});
  }
});
