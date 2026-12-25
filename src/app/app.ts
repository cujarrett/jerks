import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PLATFORM_ID,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core'
import { DOCUMENT, DecimalPipe, isPlatformBrowser } from '@angular/common'
import { AttackStats, Stats } from './stats'
import { Daily } from './daily'
import { Defenses } from './defenses'
import { LiveSource } from './live-source'
import { BORDERS_PATH, LAND_PATH, MAP_HEIGHT, MAP_WIDTH, project } from './us-map'

// One frame of the live feed.
const FRAME_MS = 35
// A ping's heat cools in 6 seconds, then its elements go.
const PING_FRAMES = Math.ceil(6000 / FRAME_MS)
// homelab-stats rebuilds its answer every five minutes.
const REFRESH_MS = 5 * 60_000
// The page opens on most of the count, and the newest attacks land after it.
// Once the count settles, each one flashes its city.
// HELD_BACK: the share of the count that lands after the page opens.
// TAIL: the share of those that trickle in one at a time, like a live feed.
// SETTLE: the share of the rest that lands each frame. The count slows to a stop in 2 to 3 seconds.
const HELD_BACK = 0.05
const TAIL = 0.2
const SETTLE = 0.08
// Scanners fire in bursts, so the trickle does too.
// BURST: the chance the next attack follows at once, from the same city when it has one queued.
// QUICK_FRAMES: the gap inside a burst, about 300 to 700 ms.
// QUIET_FRAMES: the longest pause between bursts, about 4 seconds.
const BURST = 0.6
const QUICK_FRAMES = [8, 20]
const QUIET_FRAMES = 114
// Dots fade in one by one over this long when the page opens.
const ENTRANCE_MS = 1600

// Plain words for each kind of file homelab-stats sorts a request into.
// Written in lower case. The list capitalises the first letter in CSS.
const KINDS: Record<string, string> = {
  env: 'passwords in .env files',
  wordpress: 'WordPress logins',
  php: 'PHP admin pages',
  git: 'source code in .git',
  keys: 'cloud and SSH keys',
  backup: 'database backups',
  other: 'other hidden files',
}

// Where the homelab sits, rounded to one decimal like every city on the map.
// That is about 11 km, so the mark names a town and never a house.
const HOME = project(40.5, -89.0)

interface Ping {
  id: number
  x: number
  y: number
  r: number
  // How hot the flash is, from 0.5 for one request to 1 for a thousand or more.
  heat: number
  born: number
  // A Cloudflare data centre that stopped the request. The rings colour its dot apart.
  edge: boolean
}

@Component({
  selector: 'app-root',
  imports: [Daily, DecimalPipe, Defenses, LiveSource],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly stats = inject(Stats)
  private readonly platformId = inject(PLATFORM_ID)
  private readonly document = inject(DOCUMENT)

  protected readonly data = signal<AttackStats | null>(null)
  protected readonly failed = signal(false)
  protected readonly updatedAt = signal<number | null>(null)
  // One flash and one patch of heat for each attack that arrives.
  protected readonly pings = signal<Ping[]>([])

  protected readonly viewBox = `0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`
  // The one limit on the numbers a reader cannot see, said beside how fresh they are.
  protected readonly source = ['US sources only']
  protected readonly land = LAND_PATH
  protected readonly borders = BORDERS_PATH
  // The homelab's dot is centred on 0,0, so it lands on the spot.
  protected readonly home = HOME && `translate(${HOME.x.toFixed(1)} ${HOME.y.toFixed(1)})`

  private readonly buckets = computed(() => this.data()?.timestamps.length ?? 0)

  // Every bucket is on the map from the start.
  private readonly shown = this.buckets

  // Both ends of the 30 days.
  protected readonly day = computed(() => {
    const times = this.data()?.timestamps ?? []
    if (!times.length) return ''
    const date = (seconds: number) =>
      new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    return `${date(times[0])} to ${date(times[times.length - 1])}`
  })

  // Each place with its running total after every bucket.
  // Busiest first and never reordered, so small dots draw on top and no dot replays its entrance.
  private readonly placed = computed(() => {
    const d = this.data()
    if (!d) return []
    const n = d.timestamps.length
    const places = d.places.flatMap((p) => {
      const at = project(p.lat, p.lon)
      if (!at) return []
      const upTo = runningTotal(n, p.hits)
      const edge = p.edge === true
      const name = edge ? `Cloudflare in ${p.city}, ${p.region}` : `${p.city}, ${p.region}`
      return [{ name, edge, x: at.x, y: at.y, upTo, total: upTo[n] }]
    })
    const peak = Math.max(...places.map((p) => p.total), 1)
    return places
      .map((p) => ({
        ...p,
        // Area grows with the count, kept small so one busy place cannot cover its neighbours.
        radius: (count: number) => 4 + 12 * Math.sqrt(count / peak),
      }))
      .sort((a, b) => b.total - a.total)
  })

  protected readonly dots = computed(() => {
    const f = this.shown()
    const all = this.seriesUpTo()[f] || 1
    const times = this.data()?.timestamps ?? []
    return this.placed()
      .filter((p) => p.upTo[f] > 0)
      .map((p) => {
        const count = p.upTo[f]
        // The newest bucket on the map so far in which this city sent anything.
        let last = f
        while (last > 1 && p.upTo[last] === p.upTo[last - 1]) last--
        const day = new Date(times[last - 1] * 1000).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        })
        const share = Math.round((count / all) * 100)
        const what = p.edge ? 'stopped here' : count === 1 ? 'attack' : 'attacks'
        return {
          name: p.name,
          edge: p.edge,
          x: p.x,
          y: p.y,
          r: p.radius(count),
          delay: entrance(p.name),
          detail: `${count.toLocaleString('en-US')} ${what} · ${share < 1 ? 'under 1' : share}% of all · last on ${day}`,
        }
      })
  })

  // A past day picked on the line under the big number, which then shows that day's 30-day total.
  protected readonly picked = signal<{ label: string; total: number } | null>(null)

  // The dot under the pointer, and where on the screen its label goes.
  protected readonly hovered = signal<{ name: string; left: number; top: number } | null>(null)

  // The label reads the dot's live numbers, so it keeps up while the count moves.
  protected readonly tip = computed(() => {
    const h = this.hovered()
    const dot = h && this.dots().find((d) => d.name === h.name)
    return h && dot ? { ...h, detail: dot.detail } : null
  })

  // The label is placed from the dot's own box on screen, so it lands right at any map size.
  protected point(name: string, event: Event) {
    const box = (event.currentTarget as Element).getBoundingClientRect()
    this.hovered.set({ name, left: box.left + box.width / 2, top: box.top })
  }

  // The five busiest cities.
  // A city's count holds back its own attacks still in the queue, so it ticks when its dot flashes.
  protected readonly worst = computed(() => {
    const f = this.shown()
    const held = this.held().byName
    // Data centres are where attacks were stopped, so they are not jerks.
    return this.placed()
      .filter((p) => !p.edge)
      .slice(0, 5)
      .map((p) => ({ name: p.name, count: Math.min(p.upTo[f], p.total - (held.get(p.name) ?? 0)) }))
  })

  // Every attack that reached the homelab and is not in the five rows above.
  // Smaller cities, and requests with no location. With it the card always adds up to "reached".
  protected readonly elsewhere = computed(() => {
    const reached = this.reached()
    if (!reached) return 0
    return Math.max(0, reached.now - this.worst().reduce((sum, c) => sum + c.count, 0))
  })

  // What they asked for, as a share of every attack. A kind this page has no words for is left out.
  protected readonly kinds = computed(() => {
    const d = this.data()
    // A share of the probes that reached the cluster. The edge blocks have no kind of file.
    const total = d?.kinds?.reduce((sum, k) => sum + k.count, 0) ?? 0
    if (!d?.kinds || total === 0) return []
    return d.kinds
      .filter((k) => KINDS[k.kind])
      .slice(0, 5)
      .map((k) => ({
        kind: k.kind,
        label: KINDS[k.kind],
        share: Math.round((k.count / total) * 100),
      }))
  })

  // Attacks that reached the homelab. Null with no count from Cloudflare.
  // total: the real count. now: what the page shows, less the attacks still owed.
  private readonly reached = computed(() => {
    const d = this.data()
    const waf = d?.walls?.find((w) => w.wall === 'waf')?.count
    if (!d || !waf) return null
    const total = d.probes - waf
    return { total, now: Math.max(0, total - this.held().rest) }
  })

  // The big number split by where each attack ended.
  // Null with no count from Cloudflare. The map then has no rings to explain.
  // edge: what is left of the big number, so the two halves always add up to it.
  protected readonly split = computed(() => {
    const reached = this.reached()
    return reached ? { edge: Math.max(0, this.count() - reached.now), reached: reached.now } : null
  })

  // How many attacks each wall answered. Empty until the API sends it.
  protected readonly walls = computed(() => this.data()?.walls ?? [])

  // The count each wall's row shows, cut from the split above so the rows add up to it.
  // waf: the Cloudflare half.
  // web: what is left of "reached" after the other inner walls.
  // Any other wall: its share of "reached" so far.
  protected readonly wallsNow = computed(() => {
    const split = this.split()
    const reached = this.reached()
    if (!split || !reached) return {}
    const now: Record<string, number> = { waf: split.edge }
    let others = 0
    for (const w of this.walls()) {
      if (w.wall === 'waf' || w.wall === 'web') continue
      now[w.wall] = reached.total ? Math.round((w.count * split.reached) / reached.total) : 0
      others += now[w.wall]
    }
    now['web'] = Math.max(0, split.reached - others)
    return now
  })

  // The attacks still owed, by where each will land.
  // edge: queued at a Cloudflare data centre. rest: every other one, placed or not.
  // byName: queued per place, so a city's count waits for its own flash.
  private readonly held = computed(() => {
    const byName = new Map<string, number>()
    let edge = 0
    for (const p of this.queue()) {
      byName.set(p.name, (byName.get(p.name) ?? 0) + 1)
      if (p.edge) edge++
    }
    return { edge, rest: this.owed() - edge, byName }
  })

  private readonly seriesUpTo = computed(() => {
    const d = this.data()
    return d
      ? runningTotal(
          d.series.length,
          d.series.map((count, i) => [i, count]),
        )
      : [0]
  })

  // Attacks the count still owes. It never shows more than the real total.
  private readonly owed = signal(0)

  protected readonly count = computed(() => {
    const totals = this.seriesUpTo()
    return Math.min(totals[this.shown()] ?? 0, totals[totals.length - 1] - this.owed())
  })

  // Cities attacks came from. The data centres that stopped them are not counted.
  protected readonly cities = computed(() => this.data()?.places.filter((p) => !p.edge).length ?? 0)

  protected readonly summary = computed(() => {
    const d = this.data()
    if (!d) return 'Map of the US cities that scanner requests came from'
    return `Map of the ${this.cities()} US cities that sent attacks in the last 30 days, and the Cloudflare data centres that stopped some of them`
  })

  private fetched = 0
  private nextId = 0
  // Counts every frame, so a ping knows when its second is up.
  private frame = 0
  // Frames until the next attack arrives, and the city of the last one, for bursts.
  private wait = 0
  private lastCity = ''
  // How many attacks trickle in once the count has settled.
  private tail = 0
  // The cities of the attacks still owed, in the order they will arrive.
  // Shorter than `owed` when some attacks had no location.
  private readonly queue = signal<Point[]>([])
  private timer: ReturnType<typeof setInterval> | undefined

  constructor() {
    inject(DestroyRef).onDestroy(() => clearInterval(this.timer))
    afterNextRender(async () => {
      if (!isPlatformBrowser(this.platformId)) return
      await this.load()
      const win = this.document.defaultView
      // The real count at once, with nothing moving.
      if (win?.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const total = this.data()?.probes ?? 0
      this.owed.set(Math.ceil(total * HELD_BACK))
      this.tail = Math.ceil(this.owed() * TAIL)
      this.queue.set(this.newest(this.owed()))
      this.timer = setInterval(() => this.step(), FRAME_MS)
    })
  }

  private step() {
    // A hidden tab keeps its place, so nothing arrives while nobody is looking.
    if (this.buckets() === 0 || this.document.visibilityState !== 'visible') return
    const now = ++this.frame
    const born: Ping[] = []
    // The map holds still while the count settles, so each flash after it stands out.
    const settled = this.owed() <= this.tail
    for (let due = this.due(); due > 0; due--) {
      const at = this.arrive()
      if (at && settled) born.push({ id: this.nextId++, ...at, heat: 0.85, born: now })
    }
    // A page left open stays live.
    if (Date.now() - this.fetched >= REFRESH_MS) this.load()
    this.pings.update((live) => {
      const kept = live.filter((p) => now - p.born < PING_FRAMES)
      return born.length || kept.length !== live.length ? [...kept, ...born] : live
    })
  }

  // How many attacks land on this frame.
  private due(): number {
    const fast = this.owed() - this.tail
    if (fast > 0) return Math.ceil(fast * SETTLE)
    return this.owed() > 0 && --this.wait <= 0 ? 1 : 0
  }

  // One attack lands. Inside a burst it comes from the last city when that city has one queued.
  // Bursts wait until the count has settled.
  private arrive(): Point | undefined {
    const burst = this.owed() <= this.tail && Math.random() < BURST
    const [lo, hi] = QUICK_FRAMES
    this.wait = burst
      ? lo + Math.floor(Math.random() * (hi - lo + 1))
      : Math.ceil(Math.random() * QUIET_FRAMES)
    this.owed.update((count) => count - 1)
    const queue = this.queue()
    const same = burst ? queue.findIndex((p) => p.name === this.lastCity) : -1
    const i = same >= 0 ? same : 0
    const at = queue[i]
    this.queue.set(queue.filter((_, k) => k !== i))
    this.lastCity = at?.name ?? ''
    return at
  }

  // Where the newest `count` attacks came from, oldest first.
  private newest(count: number): Point[] {
    const found: Point[] = []
    for (let b = this.buckets() - 1; b >= 0 && found.length < count; b--) {
      const bucket: Point[] = []
      for (const p of this.placed()) {
        const at = { name: p.name, x: p.x, y: p.y, r: p.radius(p.total), edge: p.edge }
        for (let k = p.upTo[b + 1] - p.upTo[b]; k > 0; k--) bucket.push(at)
      }
      // The API counts per 12 hours, so the order inside one bucket is made up.
      found.unshift(...shuffle(bucket).slice(0, count - found.length))
    }
    return found
  }

  private async load() {
    this.fetched = Date.now()
    try {
      const { data, at } = await this.stats.attacks()
      const first = this.data() === null
      const shownBefore = first ? data.probes : this.count()
      const totalsBefore = new Map(this.placed().map((p) => [p.name, p.total]))
      this.data.set(data)
      this.updatedAt.set(at)
      this.failed.set(false)
      // Attacks that arrived since the last fetch trickle in too.
      const most = Math.max(this.tail, this.owed())
      this.owed.set(Math.min(most, Math.max(0, data.probes - shownBefore)))
      if (first) return
      const arrived = this.placed().flatMap((p) => {
        const more = p.total - (totalsBefore.get(p.name) ?? 0)
        return more > 0
          ? new Array<Point>(more).fill({
              name: p.name,
              x: p.x,
              y: p.y,
              r: p.radius(p.total),
              edge: p.edge,
            })
          : []
      })
      // They land after any attack still queued from before.
      this.queue.update((queued) => [...queued, ...shuffle(arrived)].slice(0, this.owed()))
    } catch {
      this.failed.set(true)
    }
  }
}

// totals[f] is the count in the first f buckets, so totals[0] is always 0.
function runningTotal(buckets: number, hits: number[][]): number[] {
  const totals = new Array<number>(buckets + 1).fill(0)
  for (const [i, count] of hits) if (i >= 0 && i < buckets) totals[i + 1] += count
  for (let f = 1; f <= buckets; f++) totals[f] += totals[f - 1]
  return totals
}

// Where a flash goes on the map, and how big.
interface Point {
  name: string
  x: number
  y: number
  r: number
  edge: boolean
}

// A steady delay per city, spread over the entrance, so the dots come in one by one.
function entrance(name: string): number {
  let hash = 0
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0
  return hash % ENTRANCE_MS
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
