; Installer NSIS dự phòng khi Tauri không tải được NSIS từ GitHub.
; Dùng bộ NSIS 3.13 chính thức; không cần plugin riêng của Tauri.
; Build: makensis /DAPP_VERSION=0.3.2 packaging\nsis\TroLyVvc.nsi
; Nguồn portable do packaging/build_release.py tạo.

Unicode true

!ifndef APP_VERSION
  !define APP_VERSION "0.3.2"
!endif

!define APP_NAME "Tro Ly Vvc"
!define APP_EXE "TroLyVvc.exe"
!define APP_PUBLISHER "Tro Ly Vvc"
!define APP_ID "TroLyVvc"

Name "${APP_NAME}"
OutFile "..\release\TroLyVvc-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP_ID}"
InstallDirRegKey HKCU "Software\${APP_ID}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "Bộ cài ${APP_NAME}"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "© 2026 Tro Ly Vvc"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Mở ${APP_NAME}"
!define MUI_ICON "..\..\src-tauri\icons\icon.ico"
!define MUI_UNICON "..\..\src-tauri\icons\icon.ico"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "..\..\..\EULA.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "Vietnamese"
!insertmacro MUI_LANGUAGE "English"

Section "Cài đặt"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "..\portable\TroLyVvc\*"

  ; WebView2: Windows 11 có sẵn; Windows 10 sạch có thể cần bootstrapper chính thức.
  File "..\third_party\MicrosoftEdgeWebview2Setup.exe"
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $0 "" 0 webview_done
  ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $0 "" 0 webview_done
  ExecWait '"$INSTDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
  StrCmp $1 0 webview_done
  MessageBox MB_ICONEXCLAMATION|MB_OK "Không cài được Microsoft Edge WebView2. Hãy cài WebView2 Runtime từ trang Microsoft rồi chạy lại bộ cài."
  webview_done:
  Delete "$INSTDIR\MicrosoftEdgeWebview2Setup.exe"

  WriteUninstaller "$INSTDIR\uninstall.exe"

  ; Dọn shortcut tên có dấu do bản cũ tạo.
  Delete "$DESKTOP\Trợ Lý Vvc.lnk"
  RMDir /r "$SMPROGRAMS\Trợ Lý Vvc"
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"

  WriteRegStr HKCU "Software\${APP_ID}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}" "NoRepair" 1

  ; Chế độ cập nhật của Tauri updater: /UPDATE /ARGS <args>.
  ; App đã được updater đóng trước khi installer chạy; mở lại sau khi cài.
  ${GetParameters} $R0
  ${GetOptions} $R0 "/UPDATE" $R1
  ${IfNot} ${Errors}
    ${GetOptions} $R0 "/ARGS" $R2
    Exec '"$INSTDIR\${APP_EXE}" $R2'
  ${EndIf}

  ; Chỉ gỡ ứng dụng; dữ liệu người dùng nằm ở %LOCALAPPDATA%\TroLyVvc.
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$DESKTOP\Trợ Lý Vvc.lnk"
  RMDir /r "$SMPROGRAMS\Trợ Lý Vvc"

  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"
  DeleteRegKey HKCU "Software\${APP_ID}"

  RMDir /r "$INSTDIR"

  IfSilent skipDataPrompt
  MessageBox MB_YESNO|MB_ICONQUESTION "Xóa cả dữ liệu người dùng (bài viết, cấu hình, khóa đã mã hóa) trong $LOCALAPPDATA\TroLyVvc?" IDNO skipDataPrompt
  RMDir /r "$LOCALAPPDATA\TroLyVvc"
  skipDataPrompt:
SectionEnd
