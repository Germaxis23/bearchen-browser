import type { Bookmark, BookmarkFolder, BookmarkLibrary, FolderId, UnlockState } from './types'

export * from './types'

/** Normalisiert URLs, damit Mehrfachzuordnung dieselbe Seite erkennt. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url)
    u.hash = ''
    return u.toString().replace(/\/$/, '')
  } catch {
    return url.trim()
  }
}

/** Alle Vorfahren eines Ordners (inklusive des Ordners selbst). */
export function folderChain(lib: BookmarkLibrary, id: FolderId): BookmarkFolder[] {
  const byId = new Map(lib.folders.map((f) => [f.id, f]))
  const chain: BookmarkFolder[] = []
  const seen = new Set<FolderId>()
  let cur = byId.get(id)
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    chain.push(cur)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return chain
}

function isUnlocked(state: UnlockState, id: string, now = Date.now()): boolean {
  return (state.unlocked[id] ?? 0) > now
}

/**
 * Welche geschützten Elemente müssen entsperrt werden, um ein Lesezeichen zu öffnen?
 * Leeres Array = frei zugänglich. Liegt das Lesezeichen in mehreren Ordnern, genügt
 * ein frei zugänglicher Pfad NICHT – ein PIN auf irgendeinem Ordner schützt es überall
 * (sicherer Default).
 */
export function requiredUnlocks(lib: BookmarkLibrary, bookmark: Bookmark, state: UnlockState): string[] {
  const needed = new Set<string>()
  if (bookmark.protection && !isUnlocked(state, bookmark.id)) needed.add(bookmark.id)
  for (const fid of bookmark.folderIds) {
    for (const f of folderChain(lib, fid)) {
      if (f.protection && !isUnlocked(state, f.id)) needed.add(f.id)
    }
  }
  return [...needed]
}

/**
 * Findet das Lesezeichen zu einer aufgerufenen URL, damit der PIN-Schutz auch bei
 * Direktaufruf greift. Ob entsperrt werden muss, entscheidet requiredUnlocks().
 */
export function bookmarkForUrl(lib: BookmarkLibrary, url: string): Bookmark | undefined {
  const n = normalizeUrl(url)
  return lib.bookmarks.find((b) => normalizeUrl(b.url) === n)
}

export function bookmarksInFolder(lib: BookmarkLibrary, folderId: FolderId): Bookmark[] {
  return lib.bookmarks.filter((b) => b.folderIds.includes(folderId))
}
