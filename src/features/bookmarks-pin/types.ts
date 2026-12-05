/**
 * Lesezeichen mit Ordnern, Mehrfachzuordnung und PIN-Schutz (vorbereitet).
 *
 * Datenmodell:
 * - Ein Lesezeichen existiert genau einmal (`Bookmark`), kann aber in beliebig vielen
 *   Ordnern liegen (`folderIds` – n:m-Zuordnung, keine Kopien).
 * - Ordner sind verschachtelbar (`parentId`).
 * - PIN-Schutz ist sowohl auf Ordner- als auch auf Lesezeichen-Ebene möglich. Gespeichert
 *   wird nur ein scrypt-Hash (Format `scrypt$N$r$p$salt$hash`), erzeugt im Main-Process
 *   über `window.browser.pin.hash()` (siehe electron/security/pin.ts).
 * - Ein Lesezeichen ist gesperrt, wenn es selbst ODER einer seiner Ordner (inkl. Eltern)
 *   einen PIN hat und keine gültige Entsperrung vorliegt.
 */

export type BookmarkId = string
export type FolderId = string

export interface PinProtection {
  /** scrypt-Hash des PINs – niemals Klartext speichern. */
  pinHash: string
  /** Wie lange eine Entsperrung gilt (ms). 0 = nur bis Tab/Fenster geschlossen. */
  unlockTtlMs: number
  createdAt: number
}

export interface BookmarkFolder {
  id: FolderId
  name: string
  parentId: FolderId | null
  color?: string
  order: number
  protection?: PinProtection
  createdAt: number
  updatedAt: number
}

export interface Bookmark {
  id: BookmarkId
  url: string
  title: string
  favicon?: string
  /** Mehrfachzuordnung: dieselbe URL in mehreren Ordnern. */
  folderIds: FolderId[]
  tags: string[]
  /** PIN-Schutz für genau diese Webseite (greift auch beim direkten Aufruf der URL). */
  protection?: PinProtection
  createdAt: number
  updatedAt: number
}

export interface BookmarkLibrary {
  version: 1
  folders: BookmarkFolder[]
  bookmarks: Bookmark[]
}

/** Laufzeit-Zustand (nicht persistiert): welche Elemente gerade entsperrt sind. */
export interface UnlockState {
  /** id → Ablaufzeitpunkt (ms) */
  unlocked: Record<string, number>
}

export type BookmarkAction =
  | { type: 'folder:create'; name: string; parentId: FolderId | null }
  | { type: 'folder:rename'; id: FolderId; name: string }
  | { type: 'folder:delete'; id: FolderId }
  | { type: 'bookmark:add'; url: string; title: string; folderIds: FolderId[] }
  | { type: 'bookmark:assign'; id: BookmarkId; folderIds: FolderId[] }
  | { type: 'bookmark:remove'; id: BookmarkId }
  | { type: 'protect'; target: 'folder' | 'bookmark'; id: string; pin: string }
  | { type: 'unprotect'; target: 'folder' | 'bookmark'; id: string; pin: string }

export const EMPTY_LIBRARY: BookmarkLibrary = { version: 1, folders: [], bookmarks: [] }
