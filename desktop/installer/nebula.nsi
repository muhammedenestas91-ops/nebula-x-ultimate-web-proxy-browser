; NEBULA X for Windows: per-user installer (no administrator rights needed).
; Built on any OS with makensis (see make-installer.mjs). Defines: VERSION, SRC (the win-unpacked folder), ICON, OUT.
Unicode true
SetCompressor /SOLID lzma
RequestExecutionLevel user
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP "NEBULA X"
!define EXE "NEBULA X.exe"
!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"
!define CAPS "Software\Clients\StartMenuInternet\${APP}"

Name "${APP}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "${UNINST}" "InstallLocation"
BrandingText "${APP} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "${APP}"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Turkish"
!insertmacro MUI_LANGUAGE "English"

LangString DesktopLink ${LANG_TURKISH} "Masaüstü kısayolu"
LangString DesktopLink ${LANG_ENGLISH} "Desktop shortcut"

; A running copy keeps its files locked: ask it to close, then make sure it is gone.
!macro CloseApp
  nsExec::Exec 'taskkill /IM "${EXE}"'
  Sleep 1500
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Sleep 500
!macroend

Section "Install"
  !insertmacro CloseApp
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall ${APP}.exe"

  CreateShortCut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  CreateShortCut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0

  ; Apps & features entry
  WriteRegStr HKCU "${UNINST}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${UNINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\Uninstall ${APP}.exe"'
  WriteRegStr HKCU "${UNINST}" "QuietUninstallString" '"$INSTDIR\Uninstall ${APP}.exe" /S'
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNINST}" "EstimatedSize" $0

  ; Registered as a web browser, so Windows lists it under Settings > Apps > Default apps.
  WriteRegStr HKCU "Software\Classes\NebulaXURL" "" "${APP} URL"
  WriteRegStr HKCU "Software\Classes\NebulaXURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\NebulaXURL\DefaultIcon" "" '"$INSTDIR\${EXE}",0'
  WriteRegStr HKCU "Software\Classes\NebulaXURL\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr HKCU "Software\Classes\NebulaXHTML" "" "${APP} HTML"
  WriteRegStr HKCU "Software\Classes\NebulaXHTML\DefaultIcon" "" '"$INSTDIR\${EXE}",0'
  WriteRegStr HKCU "Software\Classes\NebulaXHTML\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr HKCU "${CAPS}" "" "${APP}"
  WriteRegStr HKCU "${CAPS}\DefaultIcon" "" '"$INSTDIR\${EXE}",0'
  WriteRegStr HKCU "${CAPS}\shell\open\command" "" '"$INSTDIR\${EXE}"'
  WriteRegStr HKCU "${CAPS}\Capabilities" "ApplicationName" "${APP}"
  WriteRegStr HKCU "${CAPS}\Capabilities" "ApplicationIcon" '"$INSTDIR\${EXE}",0'
  WriteRegStr HKCU "${CAPS}\Capabilities" "ApplicationDescription" "${APP} browser"
  WriteRegStr HKCU "${CAPS}\Capabilities\URLAssociations" "http" "NebulaXURL"
  WriteRegStr HKCU "${CAPS}\Capabilities\URLAssociations" "https" "NebulaXURL"
  WriteRegStr HKCU "${CAPS}\Capabilities\FileAssociations" ".html" "NebulaXHTML"
  WriteRegStr HKCU "${CAPS}\Capabilities\FileAssociations" ".htm" "NebulaXHTML"
  WriteRegStr HKCU "${CAPS}\Capabilities\FileAssociations" ".pdf" "NebulaXHTML"
  WriteRegStr HKCU "Software\RegisteredApplications" "${APP}" "${CAPS}\Capabilities"
  ; Tell Explorer that file associations changed (SHCNE_ASSOCCHANGED).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section "Uninstall"
  !insertmacro CloseApp
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST}"
  DeleteRegKey HKCU "Software\Classes\NebulaXURL"
  DeleteRegKey HKCU "Software\Classes\NebulaXHTML"
  DeleteRegKey HKCU "${CAPS}"
  DeleteRegValue HKCU "Software\RegisteredApplications" "${APP}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; Bookmarks, history and settings stay in %APPDATA%\NEBULA X (delete that folder to remove them too).
SectionEnd
