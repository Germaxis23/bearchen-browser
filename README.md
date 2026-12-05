# Bärchen Browser

Schneller, privater Desktop-Browser auf Basis von **Electron · React · TypeScript · Tailwind CSS · Vite** (electron-vite).

## Funktionen

- **Chrome-Tarnung & Google-Login** – User-Agent und `Sec-CH-UA`-Header entsprechen echtem Google Chrome (Version folgt automatisch der gebündelten Chromium-Version), `navigator.webdriver` ist `false` (ohne Script-Injektion).
- **Persistente Sessions** – `persist:main` plus beliebige Profile (`persist:profile-<name>`) mit eigenen Cookies/Logins.
- **Werbe- & Tracker-Blocker** – reine Netzwerkebene (`webRequest.onBeforeRequest`), EasyList/EasyPrivacy/EasyList Germany/uBlock-Listen werden in `userData/filters` gecacht, Zähler pro Tab, Whitelist pro Domain.
- **Erweiterungen** – entpackte Chrome-Erweiterungen laden, aktivieren/deaktivieren, entfernen (Einstellungen → Erweiterungen).
- **Tabs, Navigation, Google-Dienste**, intelligente Adresszeile (`karte …`, `maps …`, `route …` → Kartendienst), **Google-/Apple-Maps-Umschalter**.
- **KI-Launcher** – „Claude“/„Gemini“ starten die Desktop-App (klassische `.exe` oder Microsoft-Store-App), sonst Web-Version im Tab. Rechtsklick: „Im Tab öffnen“.
- **KI-Themes** – Einstellungen → Design & Themes: Wunsch beschreiben → Prompt kopieren/in Claude öffnen → KI liefert Vorschaubild + JSON → einfügen, live testen, speichern. Themes enthalten nur Farben und sind dadurch sicher.
- **Auto-Update** über GitHub Releases (`electron-updater`) mit Update-Banner.
- Vorbereitet: `src/features/bookmarks-pin` (Ordner, Mehrfachzuordnung, PIN per scrypt), `src/features/media-audio` (Gain-Boost, Limiter, 10-Band-EQ, Stimmen-Booster/-Glätter, KI-Slot).

## Entwicklung

```powershell
npm install
npm run dev        # Browser im Entwicklungsmodus starten
npm run typecheck  # TypeScript prüfen
npm run dist:win   # Windows-Installer lokal bauen (release/<version>/)
```

## Release veröffentlichen

```powershell
git tag v0.1.0
git push origin v0.1.0
```

Der Workflow `.github/workflows/release.yml` baut den NSIS-Installer und veröffentlicht ihn samt `latest.yml` als GitHub-Release. Installierte Versionen finden das Update automatisch.

## Struktur

```
electron/          Main-Process (main, preload, adblocker, filterEngine, extensions, launcher, updater, sessions, useragent, security/pin)
shared/types.ts    Gemeinsame Typen & IPC-Kanäle
src/               React-UI (components, lib, features)
```
