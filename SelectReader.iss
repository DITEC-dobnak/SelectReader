#ifndef AppVersion
  #error AppVersion must be supplied by Build-Installer.ps1.
#endif
#ifndef PayloadDir
  #error PayloadDir must be supplied by Build-Installer.ps1.
#endif
#ifndef InstallerOutputDir
  #error InstallerOutputDir must be supplied by Build-Installer.ps1.
#endif

[Setup]
AppId={{46A5B6E9-2892-4C6A-8DAF-4BA2F088BC35}
AppName=Select Reader
AppVersion={#AppVersion}
AppPublisher=DITEC-dobnak
AppPublisherURL=https://github.com/DITEC-dobnak/SelectReader
DefaultDirName={localappdata}\Programs\Select Reader
DefaultGroupName=Select Reader
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
UsePreviousTasks=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=no
UninstallDisplayIcon={app}\SelectReader.exe
SetupIconFile=SelectReader.ico
OutputDir={#InstallerOutputDir}
OutputBaseFilename=SelectReader-Setup-{#AppVersion}-win-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Messages]
ReadyLabel2a=Click Install to continue. Setup will close the installed Select Reader, forcibly if necessary. Finish any active export before continuing.

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; Flags: unchecked

[Files]
Source: "Stop-InstalledReader.ps1"; Flags: dontcopy
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[INI]
Filename: "{app}\SelectReader.install.ini"; Section: "Installation"; Key: "Mode"; String: "installed"

[Icons]
Name: "{userprograms}\Select Reader"; Filename: "{app}\SelectReader.exe"; WorkingDir: "{app}"
Name: "{userdesktop}\Select Reader"; Filename: "{app}\SelectReader.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\SelectReader.exe"; Description: "Launch Select Reader"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: files; Name: "{app}\SelectReader.install.ini"

[Code]
const
  ReaderMutex = 'Local\SelectReader.Desktop';

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
begin
  Result := '';
  { An orphaned runtime can still lock node.exe after the launcher mutex disappears. }
  if not FileExists(ExpandConstant('{app}\SelectReader.install.ini')) then Exit;
  ExtractTemporaryFile('Stop-InstalledReader.ps1');
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
    ExpandConstant('{tmp}\Stop-InstalledReader.ps1') + '"',
    ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ExitCode) then
    Result := 'Could not start the Reader shutdown helper. Close Select Reader and retry.'
  else if ExitCode <> 0 then
    Result := 'Could not stop the installed Select Reader processes. Close them and retry.';
  if Result <> '' then Log(Result);
end;

function InitializeUninstall(): Boolean;
begin
  Result := not CheckForMutexes(ReaderMutex);
  if not Result then
    SuppressibleMsgBox('Close Select Reader before uninstalling.', mbError, MB_OK, IDOK);
end;
