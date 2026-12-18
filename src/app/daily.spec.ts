import { TestBed } from '@angular/core/testing'
import { Daily } from './daily'

const day = 86_400
const today = Date.UTC(2026, 11, 18, 18) / 1000

async function mount(rolling: { at: number; total: number }[]) {
  await TestBed.configureTestingModule({ imports: [Daily] }).compileComponents()
  const fixture = TestBed.createComponent(Daily)
  fixture.componentRef.setInput('rolling', rolling)
  fixture.detectChanges()
  return fixture.nativeElement as HTMLElement
}

describe('Daily', () => {
  it('draws nothing before the API has any history', async () => {
    const el = await mount([])
    expect(el.querySelector('svg')).toBeNull()
  })

  it('shows a dotted track for the days not tracked yet', async () => {
    const el = await mount([
      { at: today - day, total: 35_000 },
      { at: today, total: 35_888 },
    ])
    expect(el.querySelector('.track')).not.toBeNull()
    expect(el.querySelector('.ends')?.textContent).toContain('since Dec 17')
  })

  it('fills the width with 30 days of history', async () => {
    const rolling = Array.from({ length: 30 }, (_, i) => ({
      at: today - (29 - i) * day,
      total: 35_000 + i,
    }))
    const el = await mount(rolling)
    expect(el.querySelector('.track')).toBeNull()
    expect(el.querySelector('.line')?.getAttribute('d')).toMatch(/^M0\.0,/)
  })
})
