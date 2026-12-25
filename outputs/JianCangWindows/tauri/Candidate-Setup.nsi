Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
CRCCheck force

!include "MUI2.nsh"
!include "x64.nsh"

!ifdef PRODUCTION
  !include "FileFunc.nsh"
  !include "StrFunc.nsh"
  ${StrStr}
  !define PRODUCT "见藏"
  !define INSTALL_DIR "$LOCALAPPDATA\Programs\JianCang-WebView2"
  !define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\JianCang.WebView2"
  !define CLOSE_MODE " -Production"
  !define UPDATE_CACHE "$APPDATA\com.jiancang.desktop.tauri\windows-webview2-updates"
  Var OnlineUpdate
  Var UpdateAttempt
!else
  !define PRODUCT "见藏 Tauri ${RELEASE_VERSION} 测试版"
  !define INSTALL_DIR "$LOCALAPPDATA\Programs\JianCang-Tauri-Candidate-${RELEASE_VERSION}"
  !define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\JianCang.Tauri.Candidate.${RELEASE_VERSION}"
  !define CLOSE_MODE ""
!endif
!define WEBVIEW2_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define STARTUP_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define STARTUP_APPROVAL_KEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
!define STARTUP_NAME "JianCang.WebView2"

Name "${PRODUCT}"
OutFile "Local-Setup.exe"
InstallDir "${INSTALL_DIR}"
VIProductVersion "${RELEASE_VERSION}.0"

!define MUI_ICON "installer.ico"
!define MUI_UNICON "installer.ico"
!define MUI_WELCOMEPAGE_TEXT "将为当前 Windows 用户单独安装${PRODUCT}。"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "启动${PRODUCT}"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchCandidate
!ifdef PRODUCTION
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipOnlineUpdatePage
  !define MUI_CUSTOMFUNCTION_ABORT CancelOnlineUpdate
!endif
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!ifdef PRODUCTION
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipOnlineUpdatePage
!endif
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileDescription" "${PRODUCT}安装程序"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileVersion" "${RELEASE_VERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "LegalCopyright" "见藏"

!macro CheckReplaceable FILE FAILURE
  ${If} ${FileExists} "${FILE}"
    ClearErrors
    FileOpen $0 "${FILE}" a
    IfErrors ${FAILURE}
    FileClose $0
  ${EndIf}
!macroend

!macro RunCandidateHelper OPERATION FAILURE
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  ClearErrors
  File /oname=Close-Candidate.ps1 "Close-Candidate.ps1"
  IfErrors ${FAILURE}
  nsExec::ExecToLog /TIMEOUT=55000 `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "& { $$ErrorActionPreference='Stop'; $$bytes=[IO.File]::ReadAllBytes([IO.Path]::Combine([Environment]::CurrentDirectory,'Close-Candidate.ps1')); $$hash=[Security.Cryptography.SHA256]::Create(); try { $$digest=[BitConverter]::ToString($$hash.ComputeHash($$bytes)).Replace('-','').ToLowerInvariant() } finally { $$hash.Dispose() }; if ($$digest -cne '${CLOSE_SCRIPT_SHA256}') { throw 'Installer helper verification failed.' }; & ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($$bytes))) '${RELEASE_VERSION}' '${OPERATION}'${CLOSE_MODE}; exit 0 }"`
  Pop $0
  StrCmp $0 "0" +2
  Goto ${FAILURE}
!macroend

!macro CloseCandidate OPERATION FAILURE
  DetailPrint "正在关闭已安装的${PRODUCT}…"
  !insertmacro RunCandidateHelper "${OPERATION}" ${FAILURE}
!macroend

!macro CheckProductionSetup BUSY
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Global\JianCang.WebView2.Setup") p.r0 ?e'
  Pop $1
  StrCmp $0 0 ${BUSY}
  StrCmp $1 183 ${BUSY}
!macroend

!macro WriteUpdateReceipt PHASE
  Push ${PHASE}
  Call WriteUpdateReceipt
!macroend

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "${INSTALL_DIR}"
  ${IfNot} ${RunningX64}
    SetErrorLevel 1
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "此安装包需要 64 位 Windows。"
    Abort
  ${EndIf}

  !ifdef PRODUCTION
    Call DetectOnlineUpdate
    ; Older clients launch without /S. Skip the progress UI as well as
    ; the wizard pages, only after the installed copy and cache path match.
    ${If} $OnlineUpdate == 1
      SetSilent silent
    ${EndIf}
    !insertmacro CheckProductionSetup setup_busy
    !insertmacro WriteUpdateReceipt "installing"
  !endif
  SetRegView 32
  ReadRegStr $0 HKLM "${WEBVIEW2_KEY}" "pv"
  StrCmp $0 "" check_user
  StrCmp $0 "0.0.0.0" 0 have_webview
  check_user:
    ReadRegStr $0 HKCU "${WEBVIEW2_KEY}" "pv"
    StrCmp $0 "" missing_webview
    StrCmp $0 "0.0.0.0" missing_webview have_webview
  missing_webview:
    !ifdef PRODUCTION
      !insertmacro WriteUpdateReceipt "webview-missing"
    !endif
    SetErrorLevel 2
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "此版本需要 Microsoft Edge WebView2 Runtime。请从微软官网安装 WebView2 Runtime，再运行本安装程序。"
    Abort
  have_webview:
  !ifdef PRODUCTION
    Return
    setup_busy:
      SetErrorLevel 5
      IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "见藏正在安装或卸载。请稍后再试。"
      Abort
  !endif
FunctionEnd

!ifdef PRODUCTION
Function WriteUpdateReceipt
  Exch $9
  Push $8
  ${If} $OnlineUpdate == 1
    ClearErrors
    FileOpen $8 "${UPDATE_CACHE}\install-receipt.setup.tmp" w
    ${IfNot} ${Errors}
      ${If} $UpdateAttempt == ""
        FileWrite $8 "${RELEASE_VERSION}|$9"
      ${Else}
        FileWrite $8 "${RELEASE_VERSION}|$9|$UpdateAttempt"
      ${EndIf}
      FileClose $8
      System::Call 'kernel32::MoveFileExW(w "${UPDATE_CACHE}\install-receipt.setup.tmp", w "${UPDATE_CACHE}\install-receipt.txt", i 9) i .r8'
      ${If} $8 == 0
        Delete "${UPDATE_CACHE}\install-receipt.setup.tmp"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $8
  Pop $9
FunctionEnd

Function DetectOnlineUpdate
  ; Older stable clients may omit the attempt id or the silent switch.
  ; The installer path, not a command-line switch, selects online mode.
  IfFileExists "$INSTDIR\jiancang-tauri.exe" 0 done
  ${GetFileName} "$EXEPATH" $0
  StrCmp $0 "JianCang-Windows-${RELEASE_VERSION}-x64-Setup.exe" 0 done
  ${GetParent} "$EXEDIR" $0
  GetFullPathName $1 "${UPDATE_CACHE}"
  StrCmp $0 $1 0 done
  ${GetFileName} "$EXEDIR" $0
  StrCpy $1 $0 9
  StrCmp $1 "download-" 0 done
  StrLen $1 $0
  StrCmp $1 15 update
  StrCmp $1 73 update done
  update:
    StrCpy $OnlineUpdate 1
    SetAutoClose true
    ${GetParameters} $0
    ${GetOptions} $0 "/ONLINEUPDATE=" $UpdateAttempt
    StrLen $1 $UpdateAttempt
    StrCmp $1 32 0 invalid_attempt
    StrCpy $1 0
    check_attempt:
      StrCpy $2 $UpdateAttempt 1 $1
      ${StrStr} $3 "0123456789abcdef" $2
      StrCmp $3 "" invalid_attempt
      IntOp $1 $1 + 1
      StrCmp $1 32 done check_attempt
    invalid_attempt:
      StrCpy $UpdateAttempt ""
  done:
FunctionEnd

Function SkipOnlineUpdatePage
  ${If} $OnlineUpdate == 1
    Abort
  ${EndIf}
FunctionEnd

Function LaunchOnlineUpdate
  !insertmacro WriteUpdateReceipt "installed"
  StrCpy $0 "--online-update-reopen"
  StrCpy $1 "${RELEASE_VERSION}|reopened"
  ${If} $UpdateAttempt != ""
    StrCpy $0 "$0 $UpdateAttempt"
    StrCpy $1 "$1|$UpdateAttempt"
  ${EndIf}
  DetailPrint "正在打开新版见藏…"
  StrCpy $2 3
  try_launch:
    ClearErrors
    ExecShell "open" "$INSTDIR\jiancang-tauri.exe" "$0" SW_SHOWNORMAL
    IfErrors 0 wait_for_ready
    ; If the shell cannot dispatch the launch, try the installed binary directly.
    ClearErrors
    Exec '"$INSTDIR\jiancang-tauri.exe" $0'
    IfErrors 0 wait_for_ready
    IntOp $2 $2 - 1
    StrCmp $2 0 launch_failed
    Sleep 500
    Goto try_launch

  ; Wait in the installation section, which runs on the worker thread.
  ; A successful ShellExecute only proves that Windows accepted the request.
  wait_for_ready:
  StrCpy $0 240
  wait_for_window:
    Sleep 250
    ClearErrors
    FileOpen $2 "${UPDATE_CACHE}\install-receipt.txt" r
    IfErrors next_check
    FileRead $2 $3 128
    FileClose $2
    StrCmp $3 $1 opened
  next_check:
    IntOp $0 $0 - 1
    StrCmp $0 0 0 wait_for_window
    SetErrorLevel 10
    ; Leave the installed receipt available to a slow startup.
    IfSilent +2
    MessageBox MB_OK|MB_ICONEXCLAMATION "见藏已更新。暂时无法确认新版窗口已打开，可从开始菜单启动。"
    Return
  launch_failed:
    !insertmacro WriteUpdateReceipt "restart-failed"
    SetErrorLevel 7
    IfSilent +2
    MessageBox MB_OK|MB_ICONEXCLAMATION "见藏已更新，但无法自动打开。请从开始菜单启动见藏。"
  opened:
FunctionEnd

Function CancelOnlineUpdate
  ${If} $OnlineUpdate == 1
    !insertmacro WriteUpdateReceipt "cancelled"
    SetErrorLevel 6
  ${EndIf}
FunctionEnd
!endif

Function LaunchCandidate
  ExecShell "open" "$INSTDIR\jiancang-tauri.exe" "" SW_SHOWNORMAL
FunctionEnd

!ifdef PRODUCTION
Section "安装见藏"
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\production-payload"
  ClearErrors
  File /r "payload/*"
  IfErrors install_failed
  WriteUninstaller "$PLUGINSDIR\production-payload\Uninstall.exe"
  IfErrors install_failed
  SetOutPath "$PLUGINSDIR"
  File /oname=Close-Candidate.ps1 "Close-Candidate.ps1"
  File /oname=Install-Production.ps1 "Install-Production.ps1"
  IfErrors install_failed
  nsExec::ExecToLog `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "& { $$ErrorActionPreference='Stop'; function Read-Helper($$name,$$expected) { $$bytes=[IO.File]::ReadAllBytes([IO.Path]::Combine([Environment]::CurrentDirectory,$$name)); $$hash=[Security.Cryptography.SHA256]::Create(); try { $$digest=[BitConverter]::ToString($$hash.ComputeHash($$bytes)).Replace('-','').ToLowerInvariant() } finally { $$hash.Dispose() }; if ($$digest -cne $$expected) { throw 'Installer helper verification failed.' }; return [scriptblock]::Create([Text.Encoding]::UTF8.GetString($$bytes)) }; $$close=Read-Helper 'Close-Candidate.ps1' '${CLOSE_SCRIPT_SHA256}'; & (Read-Helper 'Install-Production.ps1' '${INSTALL_SCRIPT_SHA256}') '${RELEASE_VERSION}' $$close -OnlineUpdate:('$OnlineUpdate' -eq '1'); exit 0 }"`
  Pop $0
  StrCmp $0 "0" installed
  StrCmp $0 "4" older_version
  StrCmp $0 "8" app_close_failed
  StrCmp $0 "9" previous_restored
  install_failed:
    !insertmacro WriteUpdateReceipt "install-failed"
    SetErrorLevel 1
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "无法安装见藏。请检查安装详情，或先退出正在运行的见藏后重试。"
    Abort
  older_version:
    !insertmacro WriteUpdateReceipt "newer-installed"
    SetErrorLevel 4
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "当前已安装较新的见藏。请使用更新版本的安装包。"
    Abort
  app_close_failed:
    !insertmacro WriteUpdateReceipt "close-failed"
    SetErrorLevel 8
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "旧版见藏未能退出。请关闭见藏及通知区域中的见藏后重试。"
    ${If} $OnlineUpdate == 1
      Quit
    ${EndIf}
    Abort
  previous_restored:
    !insertmacro WriteUpdateReceipt "previous-restored"
    SetOutPath "$INSTDIR"
    Call LaunchCandidate
    SetErrorLevel 9
    IfSilent +2
    MessageBox MB_OK|MB_ICONEXCLAMATION "更新未完成，已恢复旧版。可以重新运行更新。"
    Quit
  installed:
    SetOutPath "$INSTDIR"
    ${If} $OnlineUpdate == 1
      Call LaunchOnlineUpdate
    ${EndIf}
SectionEnd
!else
Section "安装见藏 Tauri 测试版"
  !insertmacro CloseCandidate "install" close_failed
  !insertmacro CheckReplaceable "$INSTDIR\jiancang-tauri.exe" failed
  !insertmacro CheckReplaceable "$INSTDIR\backend\node.exe" failed
  ClearErrors
  SetOutPath "$INSTDIR"
  File /r "payload/*"
  IfErrors failed
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors failed
  CreateShortCut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\jiancang-tauri.exe"
  IfErrors failed
  CreateShortCut "$DESKTOP\${PRODUCT}.lnk" "$INSTDIR\jiancang-tauri.exe"
  IfErrors failed
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${RELEASE_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\jiancang-tauri.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  IfErrors failed done
  close_failed:
    SetErrorLevel 3
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "无法自动关闭见藏 Tauri 测试版，或安装位置已变化。请退出测试版后重试。"
    Abort
  failed:
    SetErrorLevel 1
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "安装失败。请退出正在运行的见藏 Tauri 测试版并重试。"
    Abort
  done:
SectionEnd
!endif

Function un.onInit
  SetShellVarContext current
  SetRegView 32
  StrCmp $INSTDIR "${INSTALL_DIR}" 0 invalid_dir
  !ifdef PRODUCTION
    !insertmacro CheckProductionSetup setup_busy
  !endif
  Return
  !ifdef PRODUCTION
    setup_busy:
      SetErrorLevel 5
      IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "见藏正在安装或卸载。请稍后再试。"
      Abort
  !endif
  invalid_dir:
    SetErrorLevel 1
    Abort
FunctionEnd

Section "Uninstall"
  !insertmacro CloseCandidate "uninstall" failed
  !insertmacro CheckReplaceable "$INSTDIR\jiancang-tauri.exe" failed
  !insertmacro CheckReplaceable "$INSTDIR\backend\node.exe" failed
  ClearErrors
  !include "remove-payload.nsh"
  IfFileExists "$INSTDIR\jiancang-tauri.exe" failed
  IfFileExists "$INSTDIR\backend\node.exe" failed
  !ifdef PRODUCTION
    !insertmacro RunCandidateHelper "remove-shortcuts" shortcut_cleanup_failed
    Goto unregister
    shortcut_cleanup_failed:
      DetailPrint "无法清理部分见藏快捷方式。"
    unregister:
    SetRegView 64
    ReadRegStr $0 HKCU "${STARTUP_RUN_KEY}" "${STARTUP_NAME}"
    StrCmp $0 "" clear_startup_approval
    StrCmp $0 '$\"$INSTDIR\jiancang-tauri.exe$\"' 0 startup_cleanup_done
    DeleteRegValue HKCU "${STARTUP_RUN_KEY}" "${STARTUP_NAME}"
    clear_startup_approval:
    DeleteRegValue HKCU "${STARTUP_APPROVAL_KEY}" "${STARTUP_NAME}"
    startup_cleanup_done:
    SetRegView 32
  !else
    Delete "$SMPROGRAMS\${PRODUCT}.lnk"
    Delete "$DESKTOP\${PRODUCT}.lnk"
  !endif
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Goto done
  failed:
    SetErrorLevel 1
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "无法卸载当前的${PRODUCT}。请检查安装版本并退出见藏后重试。"
    Abort
  done:
SectionEnd
