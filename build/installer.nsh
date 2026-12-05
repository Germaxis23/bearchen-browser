; Eigene Texte für den Bärchen-Browser-Installer (wird von electron-builder automatisch eingebunden)

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Willkommen beim Bärchen Browser"
  !define MUI_WELCOMEPAGE_TEXT "Schön, dass du da bist!$\r$\n$\r$\nDer Bärchen Browser ist schnell, privat und gehört ganz dir:$\r$\n$\r$\n    •  Eingebauter Werbe- und Tracker-Blocker$\r$\n    •  Dark Mode für alle Webseiten$\r$\n    •  Inkognito-Fenster und getrennte Profile$\r$\n    •  Kein Tracking, keine Telemetrie$\r$\n$\r$\nDie Installation dauert nur wenige Sekunden. Klicke auf „Weiter“, um zu starten."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customHeader
  !define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "Fertig!"
  !define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "Der Bärchen Browser wurde erfolgreich installiert."
!macroend
