---
description: Hướng dẫn trực tiếp trên màn hình bằng overlay trong suốt, click-through
version: 1.1.0
tools: desktop_windows, desktop_uia_tree, desktop_find_element, desktop_screenshot, desktop_ocr, desktop_wait, desktop_verify, guide_locate, guide_step, guide_overlay, guide_wait_click, guide_verify, guide_clear
permissions: read, guide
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
    "desktop_ocr"
  ],
  "research": false,
  "steps": [
    {
      "id": "locate",
      "title": "Xác định cửa sổ và vùng cần hướng dẫn",
      "type": "tool",
      "tools": [
        "desktop_windows",
        "desktop_uia_tree",
        "desktop_find_element",
        "desktop_screenshot",
        "desktop_ocr",
        "guide_locate"
      ],
      "min_tools": 1
    },
    {
      "id": "guide",
      "title": "Hiện hướng dẫn từng bước",
      "type": "tool",
      "tools": [
        "guide_step",
        "guide_overlay",
        "guide_wait_click"
      ],
      "min_tools": 1
    },
    {
      "id": "verify",
      "title": "Kiểm chứng người dùng đã làm xong",
      "type": "tool",
      "tools": [
        "guide_verify",
        "desktop_verify"
      ],
      "min_tools": 1
    },
    {
      "id": "report",
      "title": "Tổng kết và dọn overlay",
      "type": "model"
    }
  ]
}
```

# Skill: Hướng dẫn trên màn hình

## Mục tiêu
Chỉ cho người dùng thấy cần bấm/điền ở đâu, từng bước một; không tự thao tác thay họ.

## Playbook
1. Xác định cửa sổ đích bằng `desktop_windows`; đọc UIA/screenshot/OCR nếu cần.
2. Mỗi lượt chỉ hướng dẫn **một bước** bằng `guide_step` (ưu tiên `query`) hoặc `guide_overlay` với toạ độ.
3. Panel ghi rõ: đang ở bước mấy/tổng, việc cần làm, tiêu chí xong. Không che vùng đích.
4. Gọi `guide_wait_click` để chờ người dùng bấm vào vùng đã khoanh (không cần bắt người dùng gõ “xong”).
5. Khi trả ĐÃ BẤM, kiểm chứng bằng `guide_verify` (hoặc `desktop_verify`); đạt mới sang bước tiếp theo.
6. Nếu timeout, hỏi người dùng hoặc cập nhật lại vùng; không lặp vô hạn. Khi xong/đổi ý/dừng, gọi `guide_clear`.

## Tool schema (ví dụ)
```json
{"name":"guide_step","arguments":{"instruction":"Bấm nút Lưu ở góc trên bên phải.","query":"Save","window_id":123,"step":1,"total":3}}
```
```json
{"name":"guide_overlay","arguments":{"instruction":"Điền họ tên vào ô này.","targets":[{"x":100,"y":200,"width":300,"height":40,"label":"Họ tên","number":1}],"step":2,"total":3}}
```
```json
{"name":"guide_wait_click","arguments":{"timeout":60}}
```

## Tiêu chí đạt
- Overlay trong suốt, click-through, không bấm hộ.
- Đúng cửa sổ, đúng bước, có kiểm chứng trước khi sang bước mới.
- Không khoanh ô mật khẩu; không che vùng đích.

## An toàn
- Nếu người dùng muốn tự làm, chỉ hướng dẫn; không tự chuyển sang desktop_click/type.
- Dừng ngay khi người dùng yêu cầu.