; Shared settings and sections for the TOTN Desk installers.
; Included by TOTN-Desk-AppOnly.iss and TOTN-Desk.iss.
; Compile with Inno Setup 6: iscc TOTN-Desk-AppOnly.iss  or  iscc TOTN-Desk.iss

#define AppName "TOTN Desk"
#define AppVersion "1.0.0"
#define AppPublisher "TOTN"
#define AppExeName "Start TOTN.bat"

[Setup]
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\{#AppName}
DefaultGroupName={#AppName}
OutputBaseFilename=TOTN-Desk-Setup-{#AppVersion}
#ifdef AppOnly
OutputDir=.\release-apponly
Compression=lzma2
SolidCompression=yes
#else
OutputDir=.\release
Compression=none
SolidCompression=no
DiskSpanning=yes
DiskSliceSize=2147483648
#endif
SetupIconFile=TOTN.ico
ArchitecturesInstallIn64BitMode=x64os
PrivilegesRequired=lowest
AppId={{8F3A2B1C-4D5E-6F7A-8B9C-0D1E2F3A4B5C}}
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

#ifndef AppOnly
[Types]
Name: "full"; Description: "Full installation (includes the bundled Qwen3 4B model)"
Name: "compact"; Description: "App only (no bundled models, smaller install)"
Name: "custom"; Description: "Custom installation"; Flags: iscustom

[Components]
Name: "core"; Description: "TOTN Desk application"; Types: full compact custom; Flags: fixed
Name: "model"; Description: "Bundled default model (Qwen3 4B, about 2.4 GB) - clear this box for a smaller install"; Types: full
Name: "ocr"; Description: "Bundled OCR model (Qwen2-VL 2B, about 1.6 GB) for reading pictures - clear this box for a smaller install"; Types: full
Name: "image"; Description: "Bundled Stable Diffusion 1.5 model (about 1.6 GB) for the Image tool - clear this box for a smaller install"; Types: full
#endif

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"; Flags: unchecked

[Files]
Source: "*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.gguf,*.part,*.zip,*.test.mjs,*.iss,build-release.bat,verify-*.mjs,update-release-hashes.mjs,integration-verification.json,*.log,.test-output,release,release-apponly,site,.edge-app-profile,.chrome-app-profile,models\hub"
#ifndef AppOnly
Source: "models\Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"; DestDir: "{app}\models"; Flags: ignoreversion; Components: model
Source: "models\Qwen2-VL-2B-Instruct-Q4_K_M.gguf"; DestDir: "{app}\models"; Flags: ignoreversion; Components: ocr
Source: "models\mmproj-Qwen2-VL-2B-Instruct-Q8_0.gguf"; DestDir: "{app}\models"; Flags: ignoreversion; Components: ocr
Source: "models\hub\second-state\stable-diffusion-v1-5-GGUF\stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf"; DestDir: "{app}\models\hub\second-state\stable-diffusion-v1-5-GGUF"; Flags: ignoreversion; Components: image
#endif

[InstallDelete]
; Remove the installer copy that older full builds put in the app folder.
Type: filesandordirs; Name: "{app}\release-apponly"

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExeName}"; WorkingDir: "{app}"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExeName}"; Description: "Launch {#AppName}"; Flags: nowait postinstall skipifsilent

[Code]
function InitializeUninstall(): Boolean;
var
  Answer: Integer;
begin
  Result := True;
  if DirExists(ExpandConstant('{app}\.edge-app-profile')) or DirExists(ExpandConstant('{app}\.chrome-app-profile')) or DirExists(ExpandConstant('{app}\models')) then
  begin
    // Ask before removing user data. Silent uninstall and the No button keep it.
    Answer := SuppressibleMsgBox('Also remove TOTN Desk data (the app window browser profile and downloaded models)?' + #13#10 + 'Choose No to keep your data.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO);
    if Answer = IDYES then
    begin
      DelTree(ExpandConstant('{app}\.edge-app-profile'), True, True, True);
      DelTree(ExpandConstant('{app}\.chrome-app-profile'), True, True, True);
      DelTree(ExpandConstant('{app}\models'), True, True, True);
    end;
  end;
end;
