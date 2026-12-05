import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Minimaler JSON-Store im userData-Ordner (atomares Schreiben über .tmp + rename).
 */
export class JsonStore<T extends object> {
  private data: T
  readonly file: string

  constructor(name: string, private readonly defaults: T) {
    this.file = join(app.getPath('userData'), `${name}.json`)
    this.data = this.read()
  }

  private read(): T {
    try {
      if (existsSync(this.file)) {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8'))
        if (Array.isArray(this.defaults)) return (Array.isArray(parsed) ? parsed : this.defaults) as T
        return { ...structuredClone(this.defaults), ...parsed }
      }
    } catch (err) {
      console.error(`[store] ${this.file} konnte nicht gelesen werden:`, err)
    }
    return structuredClone(this.defaults)
  }

  get(): T {
    return this.data
  }

  set(next: T): T {
    this.data = next
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(tmp, this.file)
    return this.data
  }

  patch(patch: Partial<T>): T {
    return this.set({ ...this.data, ...patch })
  }
}
