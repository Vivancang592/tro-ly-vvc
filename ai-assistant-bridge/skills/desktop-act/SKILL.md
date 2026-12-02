---
description: Thao tác desktop thật (bấm, gõ, phím, cuộn, cửa sổ) có quan sát và kiểm chứng
version: 1.0.0
tools: desktop_windows, desktop_uia_tree, desktop_find_element, desktop_screenshot, desktop_ocr, desktop_wait, desktop_click, desktop_type, desktop_key, desktop_scroll, desktop_window, desktop_verify, desktop_send, desktop_drag, desktop_open_url
permissions: read, desktop, approval
web: false
dry_run: true
---
```workflow
{
  "version": 1,
  "inspect_tools": [
    "desktop_windows",
    "desktop_uia_tree",
    "desktop_find_element",
    "desktop_screenshot",
    "desktop_ocr",
    "desktop_wait"
  ],
  "research": false,
  "steps": [
    {
      "id": "observe",
      "title": "Xác định đúng cửa sổ và phần tử",
      "type": "tool",
      "tools": [
        "desktop_windows",
        "desktop_uia_tree",
        "desktop_find_element",
        "desktop_screenshot",
        "desktop_ocr"
      ],
      "min_tools": 1
    },
    {
      "id": "plan",
      "title": "Chốt kế hoạch thao tác",
      "type": "model"
    },
    {
      "id": "act",
      "title": "Thực hiện thao tác đã chốt",
      "type": "tool",
      "tools": [
        "desktop_click",
        "desktop_type",
        "desktop_key",
        "desktop_scroll",
        "desktop_window",
        "desktop_send",
        "desktop_drag",
        "desktop_open_url"
      ],
      "confirm": true
    },
    {
      "id": "verify",
      "title": "Kiểm chứng kết quả trên màn hình",
      "type": "tool",
      "tools": [
        "desktop_verify",
        "desktop_wait",
        "desktop_uia_tree",
        "desktop_screenshot"
      ],
      "min_tools": 1
    },
    {
      "id": "report",
      "title": "Báo cáo từng bước và bằng chứng",
      "type": "model"
    }
  ]
}
```

# Skill: Thao tác desktop

## Mục tiêu
Hoàn thành thao tác trên đúng cửa sổ người dùng đang nói tới, từng bước có kiểm chứng, không đoán toạ độ/window_id.

## Playbook
1. `desktop_windows` để lấy danh sách và dòng “Cửa sổ người dùng đang nhìn phía sau app”.
2. Chọn đúng cửa sổ; đọc `desktop_uia_tree` hoặc `desktop_screenshot`/`desktop_ocr`.
3. Ưu tiên UIA (`query`, `automation_id`); chỉ dùng toạ độ khi không có phần tử.
4. Thực hiện **một** hành động mỗi lượt: `desktop_click`, `desktop_type`, `desktop_key`, `desktop_scroll` hoặc `desktop_window`.
5. Sau mỗi hành động, kiểm chứng bằng tham số `verify` hoặc `desktop_verify`; nếu chưa đạt, đổi cách thay vì lặp y nguyên.
6. Gửi tin nhắn bằng `desktop_send` (tìm nút Gửi/Send); không mặc định chỉ nhấn Enter.
7. Không thu nhỏ cửa sổ đang thao tác. Không chạm UAC/màn hình khóa/ô mật khẩu. Không dùng Win/Alt+F4 nếu chưa được duyệt.
8. Kết thúc: tóm tắt từng bước, kết quả và bằng chứng kiểm chứng.

## Tool schema (ví dụ)
```json
{"name":"desktop_click","arguments":{"query":"Save","window_id":123,"verify":"Đã lưu"}}
```
```json
{"name":"desktop_type","arguments":{"query":"Tên tệp","text":"hop-dong","window_id":123}}
```
```json
{"name":"desktop_send","arguments":{"window_id":123,"verify":"Đã gửi"}}
```

## Tiêu chí đạt
- Đúng cửa sổ; không dùng window_id cũ.
- Có ít nhất một kiểm chứng sau thao tác quan trọng.
- Thao tác nguy hiểm dừng chờ phê duyệt; lỗi được báo rõ.

## An toàn
- Không thao tác ngoài yêu cầu; không tự đóng/xóa/gửi/đăng/mua.
- Nếu cửa sổ/phần tử biến mất, quan sát lại; không đoán.