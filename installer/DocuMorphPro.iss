#define MyAppName "DocuMorph Pro"
#define MyAppVersion "2.0.0"
#define MyAppExeName "DocuMorphPro.exe"

[Setup]
AppId={{C8E7F0C7-6371-41C2-8A39-AD3F613A0887}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher=DocuMorph Pro
DefaultDirName={localappdata}\Programs\DocuMorph Pro
DefaultGroupName=DocuMorph Pro
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\..\..\outputs
OutputBaseFilename=Instalar_DocuMorph_Pro_2.0.0
SetupIconFile=..\app_icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
WizardStyle=modern
DisableWelcomePage=no
CloseApplications=yes
CloseApplicationsFilter={#MyAppExeName}
RestartApplications=no
UsePreviousAppDir=yes
UsePreviousTasks=yes
SetupLogging=yes
VersionInfoVersion=2.0.0.0
VersionInfoProductVersion=2.0.0.0
VersionInfoProductName=DocuMorph Pro
VersionInfoDescription=Instalador de DocuMorph Pro
VersionInfoCompany=DocuMorph Pro
Uninstallable=not IsPortableMode
CreateUninstallRegKey=not IsPortableMode

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos:"; Flags: checkedonce

[Files]
Source: "..\dist\DocuMorphPro\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{autoprograms}\DocuMorph Pro"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; Comment: "Abrir DocuMorph Pro"; Check: not IsPortableMode
Name: "{autodesktop}\DocuMorph Pro"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; Comment: "Abrir DocuMorph Pro"; Tasks: desktopicon; Check: not IsPortableMode

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Abrir DocuMorph Pro"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent

[Code]
function IsPortableMode: Boolean;
begin
  Result := CompareText(ExpandConstant('{param:PORTABLE|0}'), '1') = 0;
end;
