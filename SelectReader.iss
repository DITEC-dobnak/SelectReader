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
AppMutex=Local\SelectReader.Desktop
CloseApplications=no
UninstallDisplayIcon={app}\SelectReader.exe
SetupIconFile=SelectReader.ico
OutputDir={#InstallerOutputDir}
OutputBaseFilename=SelectReader-Setup-{#AppVersion}-win-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; Flags: unchecked

[Files]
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
