import { describe, expect, it } from 'vitest'
import type { MoneyRecord } from './types'
import { groupByDay } from './derive'
import { feedDays, footerLabels, gapNotice, latestGapDay, reconciliationDays, type FeedDay, type ReconciliationDay } from './reconciliationDays'

const open = { from: '', to: '' }
const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime()
const on = (day: string, amount: number, account = '储蓄卡') => ({ account, day, amount })

const routine = (id: string, amount: number, ts: number, account = '储蓄卡'): MoneyRecord => ({
  id,
  ts,
  kind: 'routine',
  category: '宠物粮',
  amount,
  note: '',
  account,
})

const budget = (id: string, dir: 'out' | 'in', amount: number, ts: number, name = '宠物粮', account = '储蓄卡'): MoneyRecord => ({
  id,
  ts,
  kind: 'budget',
  budget: name,
  dir,
  amount,
  note: '',
  account,
})

const fixed = (id: string, amount: number, ts: number, paid: boolean, periodKey: string, account = '储蓄卡'): MoneyRecord => ({
  id,
  ts,
  kind: 'fixed',
  item: '宠物粮',
  amount,
  periodKey,
  paid,
  account,
})

const transfer = (id: string, from: string, to: string, amount: number, ts: number): MoneyRecord => ({
  id,
  ts,
  kind: 'transfer',
  from,
  to,
  amount,
  note: '',
})

const shape = (days: ReconciliationDay[]) =>
  days.map((day) => ({
    dayKey: day.dayKey,
    ids: day.records.map((record) => record.id),
    outflow: day.outflow,
    closing: day.closing,
    anchor: day.anchor,
    gap: day.gap,
  }))

describe('reconciliation days', () => {
  it('shows today alone when the account has no 流水 and no anchors', () => {
    expect(reconciliationDays('储蓄卡', [], [], open, new Date(2026, 11, 10, 8))).toEqual([
      { dayKey: '2026-12-10', records: [], outflow: 0, income: null, closing: null, anchor: null, gap: null },
    ])
  })

  it('leaves closing and gap empty when 流水 exist but the account has no anchors', () => {
    const records = [routine('food', 20, at(2026, 12, 1, 9)), routine('more', 100, at(2026, 12, 2, 9))]
    expect(shape(reconciliationDays('储蓄卡', records, [], open, new Date(2026, 11, 2, 18)))).toEqual([
      { dayKey: '2026-12-02', ids: ['more'], outflow: 100, closing: null, anchor: null, gap: null },
      { dayKey: '2026-12-01', ids: ['food'], outflow: 20, closing: null, anchor: null, gap: null },
    ])
  })

  it('fills every local day from the first activity through today', () => {
    const opening = 100
    const spent = 20
    const records = [routine('food', spent, at(2026, 2, 1, 0, 0))]
    const days = reconciliationDays('储蓄卡', records, [on('2026-01-31', opening)], open, new Date(2026, 1, 2, 8))
    expect(shape(days)).toEqual([
      { dayKey: '2026-02-02', ids: [], outflow: 0, closing: opening - spent, anchor: null, gap: null },
      { dayKey: '2026-02-01', ids: ['food'], outflow: spent, closing: opening - spent, anchor: null, gap: null },
      { dayKey: '2026-01-31', ids: [], outflow: 0, closing: opening, anchor: opening, gap: null },
    ])
  })

  it('walks forward from the first anchor, keeps a gap only when a later anchor differs, and rebases the next day', () => {
    const first = 8000
    const later = 7000
    const inside = 20
    const next = 100
    const onLater = 50
    const after = 10
    const walkedLater = first - next - onLater
    const records = [
      routine('inside', inside, at(2026, 12, 1, 23, 59)),
      routine('next', next, at(2026, 12, 2, 0, 0)),
      routine('on-later', onLater, at(2026, 12, 4, 10)),
      routine('after', after, at(2026, 12, 5, 11)),
    ]
    const days = reconciliationDays('储蓄卡', records, [on('2026-12-01', first), on('2026-12-04', later)], open, new Date(2026, 11, 5, 18))
    expect(shape(days)).toEqual([
      { dayKey: '2026-12-05', ids: ['after'], outflow: after, closing: later - after, anchor: null, gap: null },
      { dayKey: '2026-12-04', ids: ['on-later'], outflow: onLater, closing: walkedLater, anchor: later, gap: later - walkedLater },
      { dayKey: '2026-12-03', ids: [], outflow: 0, closing: first - next, anchor: null, gap: null },
      { dayKey: '2026-12-02', ids: ['next'], outflow: next, closing: first - next, anchor: null, gap: null },
      { dayKey: '2026-12-01', ids: ['inside'], outflow: inside, closing: first, anchor: first, gap: null },
    ])

    const matched = reconciliationDays('储蓄卡', records, [on('2026-12-01', first), on('2026-12-04', walkedLater)], open, new Date(2026, 11, 5, 18))
    expect(shape(matched).find((day) => day.dayKey === '2026-12-04')).toMatchObject({ closing: walkedLater, anchor: walkedLater, gap: null })
    expect(shape(matched).find((day) => day.dayKey === '2026-12-05')?.closing).toBe(walkedLater - after)
  })

  it('walks backward from the first anchor, including a quiet day opened only by the date filter', () => {
    const first = 8000
    const before = 10
    const middle = 100
    const inside = 20
    const records = [
      routine('before', before, at(2026, 12, 1, 9)),
      routine('middle', middle, at(2026, 12, 2, 9)),
      routine('inside', inside, at(2026, 12, 3, 9)),
    ]
    const anchors = [on('2026-12-03', first)]
    const today = new Date(2026, 11, 3, 18)
    const openDays = reconciliationDays('储蓄卡', records, anchors, open, today)
    expect(openDays.map((day) => day.dayKey)).toEqual(['2026-12-03', '2026-12-02', '2026-12-01'])
    const filtered = reconciliationDays('储蓄卡', records, anchors, { from: '2026-11-30', to: '2026-12-03' }, today)
    expect(shape(filtered)).toEqual([
      { dayKey: '2026-12-03', ids: ['inside'], outflow: inside, closing: first, anchor: first, gap: null },
      { dayKey: '2026-12-02', ids: ['middle'], outflow: middle, closing: first - (-inside), anchor: null, gap: null },
      { dayKey: '2026-12-01', ids: ['before'], outflow: before, closing: first - (-middle + -inside), anchor: null, gap: null },
      { dayKey: '2026-11-30', ids: [], outflow: 0, closing: first - (-before + -middle + -inside), anchor: null, gap: null },
    ])
  })

  it('applies transfer in, transfer out, and both sides once, without changing 支出', () => {
    const records = [
      transfer('out', '储蓄卡', '备用金', 100, at(2026, 12, 2, 14)),
      routine('food', 20, at(2026, 12, 3, 13)),
      transfer('in', '现金', '储蓄卡', 40, at(2026, 12, 3, 15)),
      transfer('both', '储蓄卡', '储蓄卡', 25, at(2026, 12, 3, 16)),
    ]
    const days = reconciliationDays('储蓄卡', records, [on('2026-12-01', 1000)], open, new Date(2026, 11, 3, 18))
    expect(shape(days)).toEqual([
      { dayKey: '2026-12-03', ids: ['both', 'in', 'food'], outflow: 20, closing: 920, anchor: null, gap: null },
      { dayKey: '2026-12-02', ids: ['out'], outflow: 0, closing: 900, anchor: null, gap: null },
      { dayKey: '2026-12-01', ids: [], outflow: 0, closing: 1000, anchor: 1000, gap: null },
    ])
    for (const day of days) {
      if (day.records.length === 0) expect(day.outflow).toBe(0)
      else expect(day.outflow).toBe(groupByDay(day.records)[0].outflow)
    }
  })

  it('decreases for routine, budget out, unassigned budget, and paid fixed, and increases for 回血', () => {
    const records = [
      routine('food', 20, at(2026, 12, 2, 10)),
      budget('budget', 'out', 30, at(2026, 12, 2, 11)),
      budget('unassigned', 'out', 10, at(2026, 12, 2, 12), ''),
      budget('back', 'in', 15, at(2026, 12, 2, 13)),
      fixed('paid', 40, at(2026, 12, 2, 14), true, '2026-12'),
    ]
    const inputIds = records.map((record) => record.id)
    const days = reconciliationDays('储蓄卡', records, [on('2026-12-01', 1000)], open, new Date(2026, 11, 2, 18))
    expect(records.map((record) => record.id)).toEqual(inputIds)
    expect(shape(days)).toEqual([
      { dayKey: '2026-12-02', ids: ['paid', 'back', 'unassigned', 'budget', 'food'], outflow: 85, closing: 915, anchor: null, gap: null },
      { dayKey: '2026-12-01', ids: [], outflow: 0, closing: 1000, anchor: 1000, gap: null },
    ])
    expect(days[0].outflow).toBe(groupByDay(days[0].records)[0].outflow)
  })

  it('ignores an unpaid fixed mark and a paid mark superseded by a later one', () => {
    const records = [
      fixed('old', 70, at(2026, 12, 2, 9), true, '2026-11'),
      fixed('kept', 40, at(2026, 12, 2, 11), true, '2026-12'),
      fixed('open', 500, at(2026, 12, 2, 12), false, '2026-10'),
      fixed('cancel', 999, at(2026, 12, 2, 15), false, '2026-11'),
      fixed('moved', 70, at(2026, 12, 2, 16), true, '2026-12', '现金'),
    ]
    const days = reconciliationDays('储蓄卡', records, [on('2026-12-01', 500)], open, new Date(2026, 11, 2, 18))
    expect(shape(days)[0]).toEqual({ dayKey: '2026-12-02', ids: [], outflow: 0, closing: 500, anchor: null, gap: null })
  })

  it('ignores 流水 and anchors that belong to another account', () => {
    const records = [
      routine('food', 20, at(2026, 12, 2, 9)),
      routine('other', 800, at(2026, 12, 2, 10), '现金'),
      transfer('side', '现金', '备用金', 300, at(2026, 12, 2, 11)),
    ]
    const anchors = [on('2026-12-01', 500), on('2026-12-02', 50, '现金')]
    const days = reconciliationDays('储蓄卡', records, anchors, open, new Date(2026, 11, 2, 18))
    expect(shape(days)).toEqual([
      { dayKey: '2026-12-02', ids: ['food'], outflow: 20, closing: 480, anchor: null, gap: null },
      { dayKey: '2026-12-01', ids: [], outflow: 0, closing: 500, anchor: 500, gap: null },
    ])
  })

  it('walks zero and negative anchors, including a same-day movement already inside the anchor', () => {
    const records = [routine('inside', 20, at(2026, 12, 1, 9)), routine('next', 10, at(2026, 12, 2, 9))]
    const anchors = [on('2026-12-01', 0), on('2026-12-03', -10), on('2026-12-04', -50)]
    const days = reconciliationDays('储蓄卡', records, anchors, open, new Date(2026, 11, 5, 8))
    expect(shape(days)).toEqual([
      { dayKey: '2026-12-05', ids: [], outflow: 0, closing: -50, anchor: null, gap: null },
      { dayKey: '2026-12-04', ids: [], outflow: 0, closing: -10, anchor: -50, gap: -40 },
      { dayKey: '2026-12-03', ids: [], outflow: 0, closing: -10, anchor: -10, gap: null },
      { dayKey: '2026-12-02', ids: ['next'], outflow: 10, closing: -10, anchor: null, gap: null },
      { dayKey: '2026-12-01', ids: ['inside'], outflow: 20, closing: 0, anchor: 0, gap: null },
    ])
  })

  it('treats a fen-equal difference as no 对账差额, and still subtracts when the fen amounts differ', () => {
    const income = (id: string, amount: number, ts: number): MoneyRecord => ({
      id,
      ts,
      kind: 'income',
      account: '储蓄卡',
      amount,
      note: '',
    })
    const today = new Date(2026, 11, 2, 18)
    const arrived = [income('a', 0.1, at(2026, 12, 2, 9)), income('b', 0.2, at(2026, 12, 2, 10))]
    expect(0.1 + 0.2).not.toBe(0.3)
    const matched = reconciliationDays('储蓄卡', arrived, [on('2026-12-01', 0), on('2026-12-02', 0.3)], open, today)
    expect(matched.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ closing: 0.3, anchor: 0.3, income: 0.3, gap: null })
    expect(gapNotice(matched)).toBeNull()

    const dust = reconciliationDays('储蓄卡', arrived, [on('2026-12-01', 0), on('2026-12-02', 0.304)], open, today)
    expect(dust.find((day) => day.dayKey === '2026-12-02')?.gap).toBeNull()

    const real = reconciliationDays('储蓄卡', arrived, [on('2026-12-01', 0), on('2026-12-02', 0.31)], open, today)
    expect(real.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ closing: 0.3, anchor: 0.31, gap: 0.01 })
    expect(gapNotice(real)).toBe('有对账差额。立即跳转')

    const short = reconciliationDays('储蓄卡', arrived, [on('2026-12-01', 0), on('2026-12-02', 0.2)], open, today)
    expect(short.find((day) => day.dayKey === '2026-12-02')?.gap).toBe(-0.1)

    const spent = [routine('a', 0.1, at(2026, 12, 2, 9)), routine('b', 0.1, at(2026, 12, 2, 10)), routine('c', 0.1, at(2026, 12, 2, 11))]
    expect(0.1 + 0.1 + 0.1).not.toBe(0.3)
    const walked = reconciliationDays('储蓄卡', spent, [on('2026-12-01', 1), on('2026-12-02', 0.7)], open, today)
    expect(walked.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ outflow: 0.3, closing: 0.7, anchor: 0.7, gap: null })

    const firstOnly = reconciliationDays('储蓄卡', arrived, [on('2026-12-02', 1)], open, today)
    expect(firstOnly.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ closing: 1, anchor: 1, gap: null })
  })

  it('keeps the last anchor when the same account is anchored twice on one day', () => {
    const anchors = [on('2026-12-01', 8000), on('2026-12-01', 5, '现金'), on('2026-12-01', 7900)]
    expect(reconciliationDays('储蓄卡', [], anchors, open, new Date(2026, 11, 1, 12))).toEqual([
      { dayKey: '2026-12-01', records: [], outflow: 0, income: null, closing: 7900, anchor: 7900, gap: null },
    ])
  })

  it('walks anchors and movements outside the selected range, and lists only days inside it', () => {
    const records = [routine('before', 100, at(2026, 12, 2, 9)), routine('after', 5, at(2026, 12, 6, 9))]
    const days = reconciliationDays('储蓄卡', records, [on('2026-12-01', 8000)], { from: '2026-12-03', to: '2026-12-04' }, new Date(2026, 11, 10, 8))
    expect(shape(days)).toEqual([
      { dayKey: '2026-12-04', ids: [], outflow: 0, closing: 7900, anchor: null, gap: null },
      { dayKey: '2026-12-03', ids: [], outflow: 0, closing: 7900, anchor: null, gap: null },
    ])
  })

  it('shows one quiet day when a single-day filter falls inside the cap', () => {
    const days = reconciliationDays('储蓄卡', [], [on('2026-12-01', 8000)], { from: '2026-12-05', to: '2026-12-05' }, new Date(2026, 11, 10, 8))
    expect(shape(days)).toEqual([{ dayKey: '2026-12-05', ids: [], outflow: 0, closing: 8000, anchor: null, gap: null }])
  })

  it('omits quiet days after today and still shows later activity the span reaches', () => {
    const today = new Date(2026, 11, 10, 8)
    const records = [routine('later', 30, at(2026, 12, 15, 9))]
    const days = reconciliationDays('储蓄卡', records, [on('2026-12-01', 8000)], open, today)
    expect(days.map((day) => day.dayKey)).toEqual([
      '2026-12-15',
      '2026-12-10',
      '2026-12-09',
      '2026-12-08',
      '2026-12-07',
      '2026-12-06',
      '2026-12-05',
      '2026-12-04',
      '2026-12-03',
      '2026-12-02',
      '2026-12-01',
    ])
    expect(shape(days).find((day) => day.dayKey === '2026-12-15')).toEqual({
      dayKey: '2026-12-15',
      ids: ['later'],
      outflow: 30,
      closing: 7970,
      anchor: null,
      gap: null,
    })
    expect(days.find((day) => day.dayKey === '2026-12-10')?.closing).toBe(8000)
    const gap = { from: '2026-12-12', to: '2026-12-14' }
    expect(reconciliationDays('储蓄卡', records, [on('2026-12-01', 8000)], gap, today)).toEqual([])
    expect(reconciliationDays('储蓄卡', records, [on('2026-12-01', 8000)], { from: '2026-12-15', to: '2026-12-15' }, today).map((day) => day.dayKey)).toEqual(['2026-12-15'])
  })

  it('yields no days for a range entirely after today when that range has no 流水 and no anchors', () => {
    const today = new Date(2026, 11, 10, 8)
    expect(reconciliationDays('储蓄卡', [], [], { from: '2026-12-12', to: '2026-12-18' }, today)).toEqual([])
    expect(reconciliationDays('储蓄卡', [], [on('2026-12-01', 8000)], { from: '2026-12-12', to: '2026-12-18' }, today)).toEqual([])
    expect(reconciliationDays('储蓄卡', [routine('later', 30, at(2026, 12, 15, 9))], [on('2026-12-01', 8000)], { from: '2026-12-16', to: '2026-12-18' }, today)).toEqual([])
  })

  it.each([
    { from: '2026-12-01', to: '' },
    { from: '', to: '2026-12-02' },
    { from: '2026-12-02', to: '2026-12-01' },
  ])('rejects incomplete or reversed ranges: %j', (dates) => {
    expect(() => reconciliationDays('储蓄卡', [], [], dates, new Date(2026, 11, 10, 8))).toThrow('请选择完整且有效的日期范围')
  })

  it('keeps 收入 beside 支出 and in the single-account 日终余额 walk', () => {
    const income = (id: string, amount: number, ts: number, account = '储蓄卡', note = ''): MoneyRecord => ({
      id,
      ts,
      kind: 'income',
      account,
      amount,
      note,
    })
    const meals: MoneyRecord = {
      id: 'meals',
      ts: at(2026, 12, 2, 12),
      kind: 'routine',
      category: '三餐',
      amount: 30,
      note: '',
      account: '储蓄卡',
    }
    const records = [
      routine('inside', 20, at(2026, 12, 1, 9)),
      income('early', 2000, at(2026, 12, 2, 10)),
      income('other', 999, at(2026, 12, 2, 11), '备用金'),
      meals,
      income('pay', 3000, at(2026, 12, 2, 18), '储蓄卡', '示例公司'),
      transfer('move', '储蓄卡', '备用金', 80, at(2026, 12, 3, 10)),
    ]
    const anchors = [on('2026-12-01', 8000)]
    const today = new Date(2026, 11, 3, 18)
    const days = feedDays(records, '储蓄卡', [], anchors, open, today, true)
    const dec2 = days.find((day) => day.dayKey === '2026-12-02')
    expect(days.map((day) => day.dayKey)).toEqual(['2026-12-03', '2026-12-02', '2026-12-01'])
    expect(dec2?.records.map((record) => record.id)).toEqual(['pay', 'meals', 'early'])
    expect(dec2?.records.find((record) => record.id === 'pay')).toMatchObject({ account: '储蓄卡', note: '示例公司' })
    expect(dec2?.records.find((record) => record.id === 'early')).toMatchObject({ account: '储蓄卡', note: '' })
    expect(dec2).toMatchObject({ outflow: 30, income: 5000, closing: 12970, reconciled: true })
    expect(groupByDay(dec2?.records ?? [])[0]).toMatchObject({ outflow: 30, income: 5000 })
    expect(days.find((day) => day.dayKey === '2026-12-03')).toMatchObject({
      outflow: 0,
      income: null,
      closing: 12890,
      reconciled: true,
    })
    expect(days.find((day) => day.dayKey === '2026-12-03')?.records.map((record) => record.id)).toEqual(['move'])
    expect(days.find((day) => day.dayKey === '2026-12-01')).toMatchObject({
      outflow: 20,
      income: null,
      closing: 8000,
      anchor: 8000,
      gap: null,
    })

    const hidden = feedDays(
      records.filter((record) => record.id !== 'move'),
      '储蓄卡',
      [],
      anchors,
      { from: '2026-12-04', to: '2026-12-04' },
      new Date(2026, 11, 4, 18),
      true,
    )
    expect(hidden).toEqual([
      {
        dayKey: '2026-12-04',
        records: [],
        outflow: 0,
        income: null,
        closing: 12970,
        anchor: null,
        gap: null,
        reconciled: true,
      },
    ])

    const before = feedDays(
      [income('arrived', 40, at(2026, 11, 30, 9), '储蓄卡', '示例公司')],
      '储蓄卡',
      [],
      [on('2026-12-03', 8000)],
      { from: '2026-11-29', to: '2026-12-03' },
      new Date(2026, 11, 3, 18),
      true,
    )
    expect(before.find((day) => day.dayKey === '2026-11-30')).toMatchObject({
      outflow: 0,
      income: 40,
      closing: 8000,
      records: [expect.objectContaining({ id: 'arrived', account: '储蓄卡', note: '示例公司' })],
    })
    expect(before.find((day) => day.dayKey === '2026-11-29')).toMatchObject({ records: [], outflow: 0, income: null, closing: 7960 })
    expect(before.find((day) => day.dayKey === '2026-12-03')).toMatchObject({ closing: 8000, anchor: 8000, income: null })

    const anchoredIncome = feedDays(
      [income('same-day', 500, at(2026, 12, 1, 15), '储蓄卡', '示例公司')],
      '储蓄卡',
      [],
      [on('2026-12-01', 8000)],
      open,
      new Date(2026, 11, 2, 18),
      true,
    )
    expect(anchoredIncome.find((day) => day.dayKey === '2026-12-01')).toMatchObject({
      outflow: 0,
      income: 500,
      closing: 8000,
      anchor: 8000,
    })
    expect(anchoredIncome.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ income: null, outflow: 0, closing: 8000 })

    const unanchored = feedDays(
      [income('pay', 5000, at(2026, 12, 2, 18), '储蓄卡', '示例公司'), meals],
      '储蓄卡',
      [],
      [],
      open,
      today,
      true,
    )
    expect(unanchored.find((day) => day.dayKey === '2026-12-02')).toMatchObject({
      outflow: 30,
      income: 5000,
      closing: null,
      reconciled: true,
    })

    const reserve = feedDays(records, '备用金', [], [], open, today, true)
    expect(reserve.map((day) => day.dayKey)).toEqual(['2026-12-03', '2026-12-02'])
    expect(reserve.find((day) => day.dayKey === '2026-12-02')?.records.map((record) => record.id)).toEqual(['other'])
    expect(reserve.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ income: 999, outflow: 0, closing: null })
    expect(reserve.every((day) => day.records.every((record) => record.kind !== 'income' || record.account === '备用金'))).toBe(true)

    const spendingOnly = feedDays(records, '储蓄卡', ['routine:三餐'], anchors, open, today, true)
    expect(spendingOnly.map((day) => day.dayKey)).toEqual(['2026-12-02'])
    expect(spendingOnly[0]).toMatchObject({
      outflow: 30,
      income: null,
      closing: null,
      anchor: null,
      gap: null,
      reconciled: false,
    })
    expect(spendingOnly[0].records.map((record) => record.id)).toEqual(['meals'])

    const incomeOnly = feedDays(records, '储蓄卡', ['income'], anchors, open, today, true)
    expect(incomeOnly.map((day) => ({ dayKey: day.dayKey, ids: day.records.map((record) => record.id), income: day.income, outflow: day.outflow, closing: day.closing }))).toEqual([
      { dayKey: '2026-12-02', ids: ['pay', 'early'], income: 5000, outflow: 0, closing: null },
    ])

    const union = feedDays(records, '储蓄卡', ['income', 'routine:三餐'], anchors, open, today, true)
    expect(union.map((day) => day.dayKey)).toEqual(['2026-12-02'])
    expect(union[0].records.map((record) => record.id)).toEqual(['pay', 'meals', 'early'])
    expect(union[0]).toMatchObject({ outflow: 30, income: 5000, closing: null, reconciled: false })

    const all = feedDays(records, '', [], anchors, open, today, true)
    expect(all.find((day) => day.dayKey === '2026-12-02')?.records.map((record) => record.id)).toEqual(['pay', 'meals', 'other', 'early'])
    expect(all.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ outflow: 30, income: 5999, closing: null, reconciled: false })
    expect(all.find((day) => day.dayKey === '2026-12-03')).toMatchObject({ income: null, outflow: 0, closing: null })
  })
})

describe('latest gap day', () => {
  const today = new Date(2026, 11, 6, 18)
  const spent = routine('spent', 100, at(2026, 12, 2, 9))
  const anchors = [on('2026-12-01', 5000), on('2026-12-03', 4000), on('2026-12-04', 3000)]

  it('returns the latest day key among several gap days, including after the feed is reordered', () => {
    const days = feedDays([spent], '储蓄卡', [], anchors, open, today, true)
    expect(latestGapDay(days)).toBe('2026-12-04')
    expect(latestGapDay([...days].reverse())).toBe('2026-12-04')
  })

  it('returns the new latest day key after a later gap is cleared', () => {
    const cleared = anchors.filter((anchor) => anchor.day !== '2026-12-04')
    const days = feedDays([spent], '储蓄卡', [], cleared, open, today, true)
    expect(latestGapDay(days)).toBe('2026-12-03')
  })

  it('returns nothing when the feed has no gap', () => {
    const days = feedDays([spent], '储蓄卡', [], [on('2026-12-01', 5000)], open, today, true)
    expect(latestGapDay(days)).toBeNull()
  })

  it('returns nothing when a date range leaves the gap outside the feed', () => {
    const days = feedDays([spent], '储蓄卡', [], anchors, { from: '2026-12-05', to: '2026-12-06' }, today, true)
    expect(latestGapDay(days)).toBeNull()
  })

  it('returns the in-range gap day when an earlier anchor sits outside the date range', () => {
    const days = feedDays([spent], '储蓄卡', [], anchors, { from: '2026-12-04', to: '2026-12-06' }, today, true)
    expect(latestGapDay(days)).toBe('2026-12-04')
  })

  it('returns nothing for a category-filtered feed and an all-accounts feed', () => {
    const byCategory = feedDays([spent], '储蓄卡', ['routine:宠物粮'], anchors, open, today, true)
    const allAccounts = feedDays([spent], '', [], anchors, open, today, true)
    expect(latestGapDay(byCategory)).toBeNull()
    expect(latestGapDay(allAccounts)).toBeNull()
  })
})

describe('对账视图', () => {
  const today = new Date(2026, 11, 10, 8)
  const pay = (id: string, amount: number, ts: number, account = '储蓄卡'): MoneyRecord => ({
    id,
    ts,
    kind: 'income',
    account,
    amount,
    note: '示例公司',
  })
  const records = [
    routine('food', 20, at(2026, 12, 1, 9)),
    pay('pay', 100, at(2026, 12, 2, 10)),
    routine('later', 30, at(2026, 12, 15, 9)),
    routine('reserve', 8, at(2026, 12, 3, 11), '备用金'),
  ]
  const anchors = [on('2026-11-28', 1000), on('2026-12-16', 1050)]

  const presented = (days: FeedDay[]) => ({
    notice: gapNotice(days),
    days: days.map((day) => ({
      dayKey: day.dayKey,
      ids: day.records.map((record) => record.id),
      outflow: day.outflow,
      income: day.income,
      footer: day.reconciled ? footerLabels(day) : [],
    })),
  })

  const expectMoneyLines = (days: FeedDay[]) => {
    for (const day of days) {
      const hasIncome = day.records.some((record) => record.kind === 'income')
      if (day.records.length === 0) {
        expect(day.outflow.toFixed(2)).toBe('0.00')
        expect(day.income).toBeNull()
      } else if (hasIncome) {
        expect(day.income).not.toBeNull()
      } else {
        expect(day.income).toBeNull()
      }
    }
  }

  it('lists only days with records when the view is off, and leaves the anchors unchanged', () => {
    const fed = anchors.map((anchor) => ({ ...anchor }))
    const days = feedDays(records, '储蓄卡', [], anchors, open, today, false)
    expect(anchors).toEqual(fed)
    expect(presented(days)).toEqual({
      notice: null,
      days: [
        { dayKey: '2026-12-15', ids: ['later'], outflow: 30, income: null, footer: [] },
        { dayKey: '2026-12-02', ids: ['pay'], outflow: 0, income: 100, footer: [] },
        { dayKey: '2026-12-01', ids: ['food'], outflow: 20, income: null, footer: [] },
      ],
    })
    expectMoneyLines(days)
    expect(feedDays(records, '储蓄卡', [], anchors, { from: '2026-12-14', to: '2026-12-16' }, today, false).map((day) => day.dayKey)).toEqual(['2026-12-15'])
    expect(feedDays(records, '储蓄卡', [], anchors, { from: '2026-12-16', to: '2026-12-16' }, today, false)).toEqual([])
    expect(feedDays([], '储蓄卡', [], [], open, today, false)).toEqual([])
  })

  it('opens the reconciliation window through today, and keeps a later day only when it has a record or an anchor', () => {
    const fed = anchors.map((anchor) => ({ ...anchor }))
    const days = feedDays(records, '储蓄卡', [], anchors, open, today, true)
    expect(anchors).toEqual(fed)
    expect(days.map((day) => day.dayKey)).toEqual([
      '2026-12-16',
      '2026-12-15',
      '2026-12-10',
      '2026-12-09',
      '2026-12-08',
      '2026-12-07',
      '2026-12-06',
      '2026-12-05',
      '2026-12-04',
      '2026-12-03',
      '2026-12-02',
      '2026-12-01',
      '2026-11-30',
      '2026-11-29',
      '2026-11-28',
    ])
    expect(presented(days).notice).toBeNull()
    expectMoneyLines(days)
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-16')).toEqual({
      dayKey: '2026-12-16',
      ids: [],
      outflow: 0,
      income: null,
      footer: ['日终余额', '对账锚点', '修改', '清除'],
    })
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-15')).toMatchObject({
      ids: ['later'],
      outflow: 30,
      income: null,
      footer: ['日终余额', '记下日终余额'],
    })
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-02')).toMatchObject({
      ids: ['pay'],
      outflow: 0,
      income: 100,
      footer: ['日终余额', '记下日终余额'],
    })
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-10')).toMatchObject({
      ids: [],
      outflow: 0,
      income: null,
      footer: ['日终余额', '记下日终余额'],
    })
    expect(presented(days).days.find((day) => day.dayKey === '2026-11-28')).toMatchObject({
      ids: [],
      footer: ['日终余额', '对账锚点', '修改', '清除'],
    })
    const empty = feedDays([], '储蓄卡', [], [], open, today, true)
    expect(presented(empty)).toEqual({
      notice: null,
      days: [{ dayKey: '2026-12-10', ids: [], outflow: 0, income: null, footer: ['记下日终余额'] }],
    })
    expect(empty[0].outflow.toFixed(2)).toBe('0.00')
  })

  it('shows 对账差额 and 有对账差额。立即跳转 only when a day on screen has a gap', () => {
    const gapToday = new Date(2026, 11, 6, 18)
    const spent = routine('spent', 100, at(2026, 12, 2, 9))
    const gapAnchors = [on('2026-12-01', 5000), on('2026-12-03', 4000), on('2026-12-04', 3000)]
    const days = feedDays([spent], '储蓄卡', [], gapAnchors, open, gapToday, true)
    expect(gapNotice(days)).toBe('有对账差额。立即跳转')
    expect(latestGapDay(days)).toBe('2026-12-04')
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-01')?.footer).toEqual(['日终余额', '对账锚点', '修改', '清除'])
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-04')?.footer).toEqual(['日终余额', '对账锚点', '对账差额', '修改', '清除'])
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-02')).toMatchObject({
      ids: ['spent'],
      outflow: 100,
      income: null,
      footer: ['日终余额', '记下日终余额'],
    })
    expect(presented(days).days.find((day) => day.dayKey === '2026-12-06')).toMatchObject({
      ids: [],
      outflow: 0,
      income: null,
      footer: ['日终余额', '记下日终余额'],
    })
    const matched = feedDays([spent], '储蓄卡', [], [on('2026-12-01', 5000)], open, gapToday, true)
    expect(gapNotice(matched)).toBeNull()
    expect(presented(matched).days.find((day) => day.dayKey === '2026-12-01')?.footer).toEqual(['日终余额', '对账锚点', '修改', '清除'])
    const outside = feedDays([spent], '储蓄卡', [], gapAnchors, { from: '2026-12-05', to: '2026-12-06' }, gapToday, true)
    expect(gapNotice(outside)).toBeNull()
    expect(presented(outside).days.every((day) => !day.footer.includes('对账差额'))).toBe(true)
  })

  it('keeps a quiet day on or before today inside a date filter, and a later day only with a record or an anchor', () => {
    const filtered = feedDays(records, '储蓄卡', [], anchors, { from: '2026-11-30', to: '2026-12-03' }, today, true)
    expect(filtered.map((day) => day.dayKey)).toEqual(['2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30'])
    expect(feedDays(records, '储蓄卡', [], anchors, { from: '2026-11-27', to: '2026-11-28' }, today, true).map((day) => day.dayKey)).toEqual(['2026-11-28', '2026-11-27'])
    expectMoneyLines(filtered)
    expect(presented(filtered).days.find((day) => day.dayKey === '2026-11-30')).toMatchObject({
      ids: [],
      outflow: 0,
      income: null,
      footer: ['日终余额', '记下日终余额'],
    })
    expect(presented(filtered).days.find((day) => day.dayKey === '2026-12-02')).toMatchObject({
      ids: ['pay'],
      outflow: 0,
      income: 100,
    })
    expect(feedDays(records, '储蓄卡', [], anchors, { from: '2026-12-12', to: '2026-12-16' }, today, true).map((day) => day.dayKey)).toEqual(['2026-12-16', '2026-12-15'])
    expect(feedDays(records, '储蓄卡', [], anchors, { from: '2026-12-12', to: '2026-12-14' }, today, true)).toEqual([])
    expect(feedDays(records, '储蓄卡', [], [on('2026-12-01', 1000)], { from: '2026-12-16', to: '2026-12-16' }, today, true)).toEqual([])
    const futureAnchor = feedDays(records, '储蓄卡', [], [on('2026-12-16', 10)], { from: '2026-12-16', to: '2026-12-16' }, today, true)
    expect(futureAnchor.map((day) => day.dayKey)).toEqual(['2026-12-16'])
    expect(presented(futureAnchor).days[0]).toMatchObject({ ids: [], outflow: 0, income: null, footer: ['日终余额', '对账锚点', '修改', '清除'] })
  })

  it('hides the footer and the gap notice for a category filter and for 全部账户, even when the choice is on', () => {
    const gapAnchors = [on('2026-12-01', 5000), on('2026-12-03', 4000)]
    const byCategory = feedDays(records, '储蓄卡', ['routine:宠物粮'], gapAnchors, open, today, true)
    expect(presented(byCategory)).toEqual({
      notice: null,
      days: [
        { dayKey: '2026-12-15', ids: ['later'], outflow: 30, income: null, footer: [] },
        { dayKey: '2026-12-01', ids: ['food'], outflow: 20, income: null, footer: [] },
      ],
    })
    const all = feedDays(records, '', [], gapAnchors, open, today, true)
    expect(all.map((day) => day.dayKey)).toEqual(['2026-12-15', '2026-12-03', '2026-12-02', '2026-12-01'])
    expect(gapNotice(all)).toBeNull()
    expect(all.every((day) => day.reconciled === false && day.anchor === null && day.closing === null && day.gap === null)).toBe(true)
    expect(presented(all).days.find((day) => day.dayKey === '2026-12-02')).toMatchObject({ income: 100, outflow: 0, footer: [] })
    expect(presented(all).days.find((day) => day.dayKey === '2026-12-03')).toMatchObject({ ids: ['reserve'], outflow: 8, income: null, footer: [] })
    const cardOn = feedDays(records, '储蓄卡', [], anchors, open, today, true)
    const reserveOff = feedDays(records, '备用金', [], anchors, open, today, false)
    expect(cardOn.some((day) => day.reconciled && day.records.length === 0)).toBe(true)
    expect(presented(reserveOff)).toEqual({
      notice: null,
      days: [{ dayKey: '2026-12-03', ids: ['reserve'], outflow: 8, income: null, footer: [] }],
    })
  })

  it('keeps days and rows newest-first with the view on or off', () => {
    const ordered = [
      routine('older', 7, at(2026, 12, 1, 12)),
      routine('early', 10, at(2026, 12, 2, 9)),
      routine('late', 4, at(2026, 12, 2, 18)),
    ]
    const day = new Date(2026, 11, 3, 8)
    const on = feedDays(ordered, '储蓄卡', [], [], open, day, true)
    const off = feedDays(ordered, '储蓄卡', [], [], open, day, false)
    expect(on.map((item) => item.dayKey)).toEqual(['2026-12-03', '2026-12-02', '2026-12-01'])
    expect(off.map((item) => item.dayKey)).toEqual(['2026-12-02', '2026-12-01'])
    expect(on.find((item) => item.dayKey === '2026-12-02')?.records.map((record) => record.id)).toEqual(['late', 'early'])
    expect(off.find((item) => item.dayKey === '2026-12-02')?.records.map((record) => record.id)).toEqual(['late', 'early'])
    expect(presented(on).days.find((item) => item.dayKey === '2026-12-03')).toMatchObject({
      ids: [],
      outflow: 0,
      income: null,
      footer: ['记下日终余额'],
    })
  })
})
