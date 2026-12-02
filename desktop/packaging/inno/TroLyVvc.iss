; Inno Setup script tùy chọn cho Trợ Lý Vvc.
; Build NSIS mặc định bằng Tauri; script này dùng khi muốn installer Inno.
;
; Chuẩn bị: python packaging/build_release.py --skip-tauri
;          (tạo packaging/portable/TroLyVvc nếu có target/release)
; Build:    iscc /DMyAppVersion=0.3.2 packaging\inno\TroLyVvc.iss
;
; Không đóng gói khóa API hay dữ liệu người dùng.

#ifndef MyAppVersion
  #define MyAppVersion "0.3.2"
#endif

#define MyAppName "Tro Ly Vvc"
#define MyAppPublisher "Tro Ly Vvc"
#define MyAppExeName "TroLyVvc.exe"
#define MyAppId "{{8F2A5C3E-3E4B-4C41-9E5E-5C0FC4A9D7B1}"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\TroLyVvc
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\release
OutputBaseFilename=TroLyVvc-Setup-{#MyAppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName={#MyAppName}
SetupLogging=yes
LicenseFile=..\..\..\EULA.txt

[Languages]
Name: "vietnamese"; MessagesFile: "compiler:Languages\Vietnamese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "..\portable\TroLyVvc\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
