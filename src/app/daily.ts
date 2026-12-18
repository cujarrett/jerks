import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core'

// The drawing's own units. It stretches to the caption's width.
const W = 300
const H = 36
const DAYS = 30

// The 30-day total as it stood each day, drawn small under the big number.
// The line fills from the right. Days with no history yet are a dotted track.
@Component({
  selector: 'app-daily',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (points().length) {
      <div class="plot" (pointerleave)="hover.set(null)">
        <svg
          [attr.viewBox]="viewBox"
          preserveAspectRatio="none"
          role="img"
          [attr.aria-label]="summary()"
          (pointermove)="point($event)"
        >
          @if (start() > 0) {
            <line class="track" x1="0" [attr.x2]="start()" [attr.y1]="h / 2" [attr.y2]="h / 2" />
          }
          <path class="line" [attr.d]="line()" />
        </svg>
        @if (focus(); as f) {
          <i class="mark" aria-hidden="true" [style.left.%]="f.left" [style.top.%]="f.top"></i>
          <div class="tip" aria-hidden="true" [style.left.%]="f.left" [style.--at]="f.left / 100">
            <b>{{ f.label }}</b> <span>{{ f.total }} in 30 days</span>
          </div>
        } @else {
          <i class="mark" aria-hidden="true" [style.left.%]="100" [style.top.%]="last().top"></i>
        }
      </div>
      <div class="ends" aria-hidden="true">
        <span>{{
          points().length < days ? 'since ' + points()[0].label : points()[0].label
        }}</span><span>today</span>
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
      margin-top: 18px;
    }
    .plot {
      position: relative;
    }
    /* Stretched to the caption, with non-scaling strokes so the line keeps its weight. */
    svg {
      display: block;
      width: 100%;
      height: 36px;
      overflow: visible;
      touch-action: pan-y;
    }
    .track {
      stroke: var(--line);
      stroke-width: 1;
      stroke-dasharray: 2 4;
      vector-effect: non-scaling-stroke;
    }
    .line {
      fill: none;
      stroke: var(--accent);
      stroke-width: 2;
      stroke-linejoin: round;
      stroke-linecap: round;
      vector-effect: non-scaling-stroke;
    }
    /* HTML, so the stretched drawing cannot squash it. The ring keeps it clear of the line. */
    .mark {
      position: absolute;
      width: 10px;
      height: 10px;
      border: 2px solid var(--color-bg);
      border-radius: 50%;
      background: var(--accent);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }
    /* Slides from left-aligned at the first day to right-aligned at today, so it stays on screen. */
    .tip {
      position: absolute;
      top: -10px;
      padding: 6px 10px;
      border: 1px solid var(--line);
      border-radius: 10px;
      background: rgba(29, 29, 31, 0.92);
      transform: translate(calc(var(--at, 0.5) * -100%), -100%);
      white-space: nowrap;
      pointer-events: none;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .tip span {
      color: var(--ink-2);
    }
    .ends {
      display: flex;
      justify-content: space-between;
      margin-top: 4px;
      font-size: 11px;
      color: var(--ink-2);
    }
  `,
})
export class Daily {
  // The 30-day total at the end of each day, oldest first. `at` is in seconds.
  readonly rolling = input.required<{ at: number; total: number }[]>()

  protected readonly h = H
  protected readonly days = DAYS
  protected readonly viewBox = `0 0 ${W} ${H}`
  protected readonly hover = signal<number | null>(null)

  // The newest 30 days, each placed from the right so today always sits at the end.
  // The scale hugs the line, so a change of a few hundred still shows.
  protected readonly points = computed(() => {
    const days = this.rolling().slice(-DAYS)
    const totals = days.map((d) => d.total)
    const lo = Math.min(...totals)
    const span = Math.max(...totals) - lo
    return days.map((d, i) => {
      const x = W - (days.length - 1 - i) * (W / (DAYS - 1))
      const y = span ? H - ((d.total - lo) / span) * H : H / 2
      return {
        x,
        y,
        left: (x / W) * 100,
        top: (y / H) * 100,
        total: d.total.toLocaleString('en-US'),
        label: new Date(d.at * 1000).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        }),
      }
    })
  })

  protected readonly start = computed(() => this.points()[0]?.x ?? W)
  protected readonly last = computed(() => this.points()[this.points().length - 1])

  protected readonly line = computed(() => {
    const p = this.points()
    return p.length > 1 ? 'M' + p.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join('L') : ''
  })

  protected readonly focus = computed(() => {
    const i = this.hover()
    return i === null ? null : this.points()[i]
  })

  protected readonly summary = computed(() => {
    const p = this.points()
    return `The 30-day total each day from ${p[0]?.label} to today: ${p.map((q) => q.total).join(', ')}`
  })

  // The nearest day to the pointer. Days count back from the right edge.
  protected point(event: PointerEvent) {
    const n = this.points().length
    const box = (event.currentTarget as Element).getBoundingClientRect()
    const back = Math.round(((box.right - event.clientX) / box.width) * (DAYS - 1))
    this.hover.set(Math.max(0, Math.min(n - 1, n - 1 - back)))
  }
}
