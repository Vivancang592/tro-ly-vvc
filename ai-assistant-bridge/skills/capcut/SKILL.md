---
description: Phát hiện CapCut, kiểm tra yêu cầu và chuẩn bị quy trình dựng video có kiểm chứng
version: 1.0.0
tools: capcut_detect, capcut_requirements, capcut_project, capcut_apply, capcut_export, capcut_verify, video_probe, video_scenes, video_frame_extract, video_plan, desktop_windows, desktop_uia_tree, desktop_find_element, desktop_screenshot, desktop_ocr, desktop_wait, desktop_click, desktop_type, desktop_key, desktop_verify, desktop_drag, guide_locate, guide_step, guide_overlay, guide_verify, guide_clear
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
    "video_probe",
    "video_scenes"
  ],
  "research": false,
  "steps": [
    {
      "id": "detect",
      "title": "Phát hiện CapCut và kiểm tra yêu cầu",
      "type": "tool",
      "tools": [
        "capcut_detect",
        "capcut_requirements"
      ],
      "min_tools": 1
    },
    {
      "id": "prepare",
      "title": "Phân tích video nguồn và lập timeline",
      "type": "tool",
      "tools": [
        "video_probe",
        "video_scenes",
        "video_frame_extract",
        "video_plan"
      ],
      "optional": true
    },
    {
      "id": "project",
      "title": "Tạo gói dự án/EDL CapCut",
      "type": "tool",
      "tools": [
        "capcut_project"
      ],
      "confirm": true,
      "optional": true
    },
    {
      "id": "edit",
      "title": "Xuất timeline/EDL để dựng",
      "type": "tool",
      "tools": [
        "capcut_apply"
      ],
      "confirm": true,
      "optional": true
    },
    {
      "id": "verify",
      "title": "Kiểm chứng CapCut/cửa sổ",
      "type": "tool",
      "tools": [
        "capcut_verify",
        "desktop_verify"
      ],
      "min_tools": 1,
      "optional": true
    },
    {
      "id": "export",
      "title": "Xuất video nếu adapter đã kiểm thử",
      "type": "tool",
      "tools": [
        "capcut_export"
      ],
      "confirm": true,
      "optional": true
    },
    {
      "id": "report",
      "title": "Báo cáo kết quả CapCut hoặc fallback",
      "type": "model"
    }
  ]
}
```

# Skill: CapCut

## Mục tiêu
Xác định CapCut desktop có sẵn và đủ điều kiện; chỉ tự dựng khi quy trình đã được kiểm thử. Nếu chưa, báo checklist hoặc chuyển sang hướng dẫn/EDL.

## Playbook
1. Gọi `capcut_detect` và `capcut_requirements`; báo phiên bản/đường dẫn/checklist/quyền/dung lượng.
2. Nếu CapCut không có hoặc phiên bản chưa kiểm thử: báo rõ **không hứa automation**; dùng `video_*` để phân tích và `capcut_project`/`capcut_apply` để xuất gói **timeline JSON/EDL/storyboard** trong workspace, hoặc chuyển sang hướng dẫn từng bước bằng `guide_*`/`desktop_*`.
3. Nếu có phiên bản đã kiểm thử: quan sát cửa sổ CapCut bằng `desktop_windows`/`desktop_uia_tree`/`desktop_screenshot`, mở đúng cửa sổ, thực hiện từng bước và kiểm chứng.
4. Chuẩn bị asset và timeline bằng `video_probe`/`video_scenes`/`video_frame_extract`/`video_plan`; không tạo video.
5. Tạo gói dự án bằng `capcut_project`, xuất timeline/EDL bằng `capcut_apply`; export chỉ bằng `capcut_export` khi adapter đã kiểm thử và người dùng xác nhận. Không thao tác ngoài CapCut.
6. Không lách DRM/bản quyền; không tự xóa/ghi đè project; kiểm chứng trước khi báo hoàn tất.

## Tool schema (ví dụ)
```json
{"name":"capcut_detect","arguments":{}}
```
```json
{"name":"capcut_requirements","arguments":{}}
```
```json
{"name":"capcut_verify","arguments":{"expect_text":"Export"}}
```
```json
{"name":"capcut_project","arguments":{"name":"video-30s","source":"video/demo.mp4","segments":[{"start":2,"end":8,"label":"Hook"}]}}
```
```json
{"name":"capcut_export","arguments":{"path":"C:/Users/ban/Videos/video-30s.mp4"}}
```

## Tiêu chí đạt
- Báo đúng thiếu CapCut/điều kiện thay vì hứa automation.
- Trên bản đã kiểm thử: hoàn thành video 30–60 giây, có báo cáo/kiểm chứng.
- Không thao tác ngoài CapCut; không vi phạm bản quyền.

## An toàn
- Dừng nếu CapCut hỏi đăng nhập/thanh toán; để người dùng tự xử lý.
- Không tự xóa/ghi đè project hoặc media gốc.