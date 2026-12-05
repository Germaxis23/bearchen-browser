/**
 * Kompakte Netzwerk-Filter-Engine für Adblock-Plus/uBlock-Syntax.
 *
 * Unterstützt: `||host^`, Wildcards `*`, Separator `^`, Anker `|`, Ausnahmen `@@`,
 * Optionen `third-party`/`first-party`, Ressourcentypen, `domain=`.
 * Ignoriert bewusst: kosmetische Regeln (##), Scriptlets (+js), Regex-Regeln und
 * Modifikatoren, die Antworten verändern (csp, removeparam, …) – es wird ausschließlich
 * auf Netzwerkebene blockiert, ohne Code in Seiten einzuschleusen.
 *
 * Performance: reine Host-Regeln liegen in einer Map (Lookup über Host-Suffixe),
 * alle übrigen Regeln sind über ihr längstes "Token" indiziert. Pro Anfrage werden nur
 * die Regeln der Tokens geprüft, die tatsächlich in der URL vorkommen.
 */

export type RequestType =
  | 'script'
  | 'image'
  | 'stylesheet'
  | 'xmlhttprequest'
  | 'subdocument'
  | 'media'
  | 'font'
  | 'object'
  | 'ping'
  | 'websocket'
  | 'other'

export interface MatchRequest {
  url: string
  /** kleingeschriebene URL */
  lowerUrl: string
  host: string
  type: RequestType
  pageHost: string
  thirdParty: boolean
}

interface Rule {
  regex: RegExp | null
  thirdParty?: boolean
  types?: Set<RequestType>
  notTypes?: Set<RequestType>
  includeDomains?: string[]
  excludeDomains?: string[]
}

const TYPE_ALIASES: Record<string, RequestType> = {
  script: 'script',
  image: 'image',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  subdocument: 'subdocument',
  frame: 'subdocument',
  media: 'media',
  font: 'font',
  object: 'object',
  ping: 'ping',
  beacon: 'ping',
  websocket: 'websocket',
  other: 'other'
}

/** Optionen, die nichts am Block-Verhalten ändern und ignoriert werden dürfen. */
const IGNORED_OPTIONS = new Set(['important', 'match-case', 'all', 'popunder', 'redirect', 'redirect-rule'])

/** Optionen, bei denen wir die Regel komplett verwerfen (nicht netzwerkseitig umsetzbar). */
const UNSUPPORTED_OPTIONS = new Set([
  'csp', 'removeparam', 'queryprune', 'rewrite', 'replace', 'header', 'permissions',
  'popup', 'document', 'doc', 'elemhide', 'ehide', 'generichide', 'ghide', 'specifichide',
  'shide', 'genericblock', 'badfilter', 'inline-script', 'inline-font', 'cname', 'urlskip',
  'to', 'method', 'ipaddress', 'denyallow', 'strict1p', 'strict3p', 'webrtc', 'empty', 'mp4'
])

const TOKEN_RE = /[a-z0-9%]{2,}/g
const PURE_HOST_RE = /^\|\|([a-z0-9.-]+)\^?$/

function escapeRegex(s: string): string {
  return s.replace(/[.+?${}()[\]\\/]/g, '\\$&')
}

function compilePattern(pattern: string): RegExp {
  let p = pattern
  let prefix = ''
  let suffix = ''
  if (p.startsWith('||')) {
    prefix = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^\\/?#]*\\.)?'
    p = p.slice(2)
  } else if (p.startsWith('|')) {
    prefix = '^'
    p = p.slice(1)
  }
  if (p.endsWith('|')) {
    suffix = '$'
    p = p.slice(0, -1)
  }
  const body = escapeRegex(p)
    .replace(/\*/g, '.*')
    .replace(/\^/g, '(?:[^a-z0-9_.%-]|$)')
    .replace(/\|/g, '\\|')
  return new RegExp(prefix + body + suffix)
}

/** Wählt das längste Token, das garantiert vollständig in passenden URLs vorkommt. */
function pickToken(pattern: string): string | null {
  const anchoredStart = pattern.startsWith('|')
  const anchoredEnd = pattern.endsWith('|') || pattern.endsWith('^')
  const p = pattern.replace(/^\|\|?/, '').replace(/\|$/, '')
  let best: string | null = null
  for (const m of p.matchAll(TOKEN_RE)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    const before = start === 0 ? (anchoredStart ? '' : '*') : p[start - 1]
    const after = end === p.length ? (anchoredEnd ? '' : '*') : p[end]
    if (before === '*' || after === '*') continue
    if (m[0] === 'http' || m[0] === 'https' || m[0] === 'www' || m[0] === 'com') continue
    if (!best || m[0].length > best.length) best = m[0]
  }
  return best
}

export function registrableDomain(host: string): string {
  const parts = host.split('.')
  if (parts.length <= 2) return host
  const last = parts[parts.length - 1]
  const second = parts[parts.length - 2]
  // grobe Behandlung zweistufiger TLDs wie co.uk, com.au, co.jp
  if (last.length === 2 && second.length <= 3 && ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ne', 'or'].includes(second)) {
    return parts.slice(-3).join('.')
  }
  return parts.slice(-2).join('.')
}

function hostMatches(host: string, domain: string): boolean {
  if (!host) return false
  // uBlock-"Entity"-Syntax: "example.*" passt auf example.com, example.de, www.example.co.uk …
  if (domain.endsWith('.*')) return `.${host}`.includes(`.${domain.slice(0, -1)}`)
  return host === domain || host.endsWith(`.${domain}`)
}

class RuleSet {
  hostRules = new Map<string, Rule[]>()
  tokenRules = new Map<string, Rule[]>()
  genericRules: Rule[] = []
  size = 0

  add(pattern: string, rule: Omit<Rule, 'regex'>): void {
    this.size++
    const pure = PURE_HOST_RE.exec(pattern)
    if (pure) {
      const list = this.hostRules.get(pure[1]) ?? []
      list.push({ ...rule, regex: null })
      this.hostRules.set(pure[1], list)
      return
    }
    const full: Rule = { ...rule, regex: compilePattern(pattern) }
    const token = pickToken(pattern)
    if (token) {
      const list = this.tokenRules.get(token) ?? []
      list.push(full)
      this.tokenRules.set(token, list)
    } else {
      this.genericRules.push(full)
    }
  }

  matches(req: MatchRequest, tokens: Set<string>): boolean {
    // 1) Host-Regeln über alle Host-Suffixe
    let h = req.host
    while (h) {
      const rules = this.hostRules.get(h)
      if (rules && rules.some((r) => optionsMatch(r, req))) return true
      const dot = h.indexOf('.')
      if (dot < 0) break
      h = h.slice(dot + 1)
    }
    // 2) Token-indizierte Regeln
    for (const t of tokens) {
      const rules = this.tokenRules.get(t)
      if (rules && rules.some((r) => optionsMatch(r, req) && r.regex!.test(req.lowerUrl))) return true
    }
    // 3) Generische Regeln ohne Token
    return this.genericRules.some((r) => optionsMatch(r, req) && r.regex!.test(req.lowerUrl))
  }

  clear(): void {
    this.hostRules.clear()
    this.tokenRules.clear()
    this.genericRules = []
    this.size = 0
  }
}

function optionsMatch(rule: Rule, req: MatchRequest): boolean {
  if (rule.thirdParty !== undefined && rule.thirdParty !== req.thirdParty) return false
  if (rule.types && !rule.types.has(req.type)) return false
  if (rule.notTypes && rule.notTypes.has(req.type)) return false
  if (rule.includeDomains && !rule.includeDomains.some((d) => hostMatches(req.pageHost, d))) return false
  if (rule.excludeDomains && rule.excludeDomains.some((d) => hostMatches(req.pageHost, d))) return false
  return true
}

export class FilterEngine {
  private block = new RuleSet()
  private allow = new RuleSet()

  get size(): number {
    return this.block.size + this.allow.size
  }

  clear(): void {
    this.block.clear()
    this.allow.clear()
  }

  /** Parst eine komplette Filterliste und liefert die Anzahl übernommener Regeln. */
  addList(text: string): number {
    let count = 0
    for (const raw of text.split(/\r?\n/)) {
      if (this.addRule(raw.trim())) count++
    }
    return count
  }

  addRule(line: string): boolean {
    if (!line || line.startsWith('!') || line.startsWith('[') || line.startsWith('#')) return false
    // kosmetische Regeln / Scriptlets / HTML-Filter
    if (/#[@?$%]?#|#\+js\(|\$\$|##\^/.test(line)) return false

    let exception = false
    if (line.startsWith('@@')) {
      exception = true
      line = line.slice(2)
    }
    // Regex-Regeln überspringen (teuer, selten nötig)
    if (line.startsWith('/') && line.lastIndexOf('/') > 0 && /\/(\$|$)/.test(line.slice(1))) return false

    let pattern = line
    const rule: Omit<Rule, 'regex'> = {}
    const dollar = line.lastIndexOf('$')
    if (dollar > 0 && !line.slice(dollar).includes('/')) {
      pattern = line.slice(0, dollar)
      const opts = line.slice(dollar + 1).toLowerCase().split(',')
      const types = new Set<RequestType>()
      const notTypes = new Set<RequestType>()
      for (const opt of opts) {
        const neg = opt.startsWith('~')
        const raw = neg ? opt.slice(1) : opt
        const [name, value] = raw.split('=', 2)
        if (name === 'third-party' || name === '3p') rule.thirdParty = !neg
        else if (name === 'first-party' || name === '1p') rule.thirdParty = neg
        else if (name === 'domain' || name === 'from') {
          const inc: string[] = []
          const exc: string[] = []
          let unparsedInclude = false
          for (const d of (value ?? '').split('|')) {
            if (!d) continue
            const negDomain = d.startsWith('~')
            const name = negDomain ? d.slice(1) : d
            // nur "host" oder "entity.*" verstehen wir – Regex-/Wildcard-Domains nicht
            const ok = /^[a-z0-9.-]+(\.\*)?$/.test(name) && !name.slice(0, -2).includes('*')
            if (!ok) {
              if (!negDomain) unparsedInclude = true
              continue
            }
            ;(negDomain ? exc : inc).push(name)
          }
          // Eine Regel, deren Seiten-Einschränkung wir nicht auswerten können, darf NICHT
          // zur globalen Regel werden (sonst z. B. "*.gif" auf allen Seiten) → verwerfen.
          if (unparsedInclude && inc.length === 0) return false
          if (inc.length) rule.includeDomains = inc
          if (exc.length) rule.excludeDomains = exc
        } else if (TYPE_ALIASES[name]) {
          ;(neg ? notTypes : types).add(TYPE_ALIASES[name])
        } else if (IGNORED_OPTIONS.has(name)) {
          continue
        } else if (UNSUPPORTED_OPTIONS.has(name)) {
          return false
        } else {
          return false // unbekannte Option → lieber nicht blockieren
        }
      }
      if (types.size) rule.types = types
      if (notTypes.size) rule.notTypes = notTypes
    }

    pattern = pattern.toLowerCase()
    if (!pattern || pattern === '*' || pattern === '|' || pattern === '||') return false
    // extrem generische Regeln ohne Einschränkung vermeiden (False Positives)
    if (pattern.replace(/[*^|]/g, '').length < 3 && !rule.includeDomains) return false

    try {
      ;(exception ? this.allow : this.block).add(pattern, rule)
      return true
    } catch {
      return false
    }
  }

  /** true = Anfrage blockieren. */
  shouldBlock(req: MatchRequest): boolean {
    const tokens = new Set(req.lowerUrl.match(TOKEN_RE) ?? [])
    if (!this.block.matches(req, tokens)) return false
    return !this.allow.matches(req, tokens)
  }
}
