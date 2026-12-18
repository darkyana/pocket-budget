import { describe, expect, it } from 'vitest'
import { effectiveRecords, fixedExpensesThisPeriod, monthOverview } from '../core/derive'
import { freshState, migrate } from './migrate'
import { buildVoucher, parseVoucher } from './voucher'

const file = buildVoucher(freshState())
const now = new Date(2026, 2, 8, 10)
const row = { id: 'a', ts: now.getTime(), kind: 'routine', amount: 7, note: '', category: '三餐', account: '备用金' }
const parse = (patch: object) => parseVoucher(JSON.stringify({ ...file, ...patch }))
const settings = {
  dayType: '示例日',
  dayPlans: { 示例日: [{ name: '三餐', expect: 30 }] },
  accounts: ['备用金'],
  pools: [{ name: '购物', month: 200, weekAllow: 50 }],
  commitments: [{ name: '物业费', amount: 25 }, { name: '会员年费', amount: 30, cycle: 'yearly' }],
}
const payment = { id: 'm', ts: now.getTime(), kind: 'commitment', amount: 25, item: '物业费', paid: true }
function legacy(schemaVersion: number, events: object[]) {
  return parse({ schemaVersion, records: undefined, settings, events })
}

describe('backup compatibility', () => {
  it('migrates monthly events, pools and account-free entries', () => {
    const state = legacy(1, [
      { ...payment, monthKey: '2026-03' },
      { ...row, kind: 'rhythm', account: undefined },
      { id: 'p', ts: row.ts, kind: 'pool', pool: '购物', amount: 4, dir: 'in', note: '' },
    ])
    expect(state.settings.budgets).toEqual([{ name: '购物', month: 200 }])
    expect(state.settings.anchors).toEqual([])
    expect(state.records).toMatchObject([
      { id: 'm', kind: 'fixed', periodKey: '2026-03' },
      { id: 'a', kind: 'routine' },
      { id: 'p', kind: 'budget', budget: '购物' },
    ])
  })

  it('keeps payment history while settling each period independently', () => {
    const events = [true, false, true, true, false].map((paid, i) => ({
      ...payment, id: String(i), ts: row.ts + i, paid,
      ...(i < 3 ? { periodKey: '2026-03' } : { periodKey: '2026', item: '会员年费', amount: 30 }),
    }))
    const { records, settings } = legacy(2, events)
    expect(records).toEqual(events.map(e => ({ ...e, kind: 'fixed' })))
    expect(effectiveRecords(records)).toEqual([records[2]])
    expect(fixedExpensesThisPeriod(records, settings, now).map(f => f.paid)).toEqual([true, false])
  })

  it('preserves valid edits, distinct IDs and optional historical accounts', () => {
    const records = [row, { ...row, id: 'b' }, { ...row, id: 'c', account: '' }, { ...row, id: 'd', account: undefined }]
    const settings = { ...file.settings, budgets: [{ name: '购物', month: 321.25 }] }
    expect(parse({ settings, records })).toEqual({ schemaVersion: 4, settings, records })
    expect(parse({ records: [] }).records).toEqual([])
  })

  const unassigned = { id: 'entry', ts: now.getTime(), kind: 'budget', budget: '', dir: 'out', amount: 5, note: '', account: '备用金' }

  it.each([{ budgets: [] }, { budgets: [{ name: '购物', month: 80 }] }])(
    'preserves an unassigned expense with budgets $budgets',
    ({ budgets }) => {
      const state = parse({ settings: { ...file.settings, budgets }, records: [unassigned] })
      expect(state.records).toEqual([unassigned])
      expect(monthOverview(state.records, now)).toMatchObject({ totalAmount: 5, unassigned: { count: 1, amount: 5 } })
      expect(parseVoucher(JSON.stringify(buildVoucher(state)))).toEqual(state)
    },
  )

  it('keeps unassigned refunds and still requires a valid direction', () => {
    const refund = { ...unassigned, dir: 'in' }
    expect(parse({ records: [refund] }).records).toEqual([refund])
    expect(() => parse({ records: [{ ...unassigned, dir: 'other' }] })).toThrow()
  })

  it.each([undefined, null, ' ', '\t', 0, false, {}])('rejects an invalid budget label %j', budget => {
    expect(() => parse({ records: [row, { ...unassigned, budget }] })).toThrow()
  })

  it('retains existing parsing for extensions, aliases and fractional values', () => {
    const events = [{ ...row, extra: 'sample', amount: 7.125 }]
    expect(parse({ records: undefined, events }).records).toEqual(events)
    expect(parse({ schemaVersion: 5, records: events }).records).toEqual(events)
  })

  it('keeps local recovery separate from explicit replacement', () => {
    const settings = { ...file.settings, anchors: false }
    expect(migrate({ ...file, settings }).settings.anchors).toEqual([])
    expect(() => parse({ settings })).toThrow()
  })

  it.each([
    { events: [row] }, { records: null, events: [] }, { exported_at: null },
    { format: undefined, voucher_schema_version: '1.1', rows: [] },
    { schemaVersion: 2, records: undefined, settings: { ...settings, pools: false }, events: [] },
    { schemaVersion: 1, records: undefined, settings, events: [{ ...payment, monthKey: '2026' }] },
  ])('rejects incomplete or ambiguous envelope %#', patch => {
    expect(() => parse(patch)).toThrow()
  })

  it.each([
    { budgets: true }, { budgets: undefined }, { budgets: [{ name: '购物', month: '30' }] },
    { accounts: [null] }, { accounts: undefined }, { dayType: [] }, { dayPlans: undefined },
    { dayPlans: { 工作日: [{ name: '三餐', expect: '8' }], 周末日: [] } },
    { fixedExpenses: undefined }, { fixedExpenses: [{ name: '物业费', amount: 5, cycle: 'weekly' }] },
    { anchors: undefined }, { anchors: false }, { anchors: [{ account: '备用金', day: '2026-02-29', amount: 0 }] },
    { anchors: [{ account: '备用金', day: '2026-03-01', amount: null }] },
    { lastAccount: [] }, { lastTransferTo: true }, { routineSpendRatio: '0.5' }, { dayTypeSetFor: '2026-13-01' },
  ])('rejects malformed settings %#', patch => {
    expect(() => parse({ settings: { ...file.settings, ...patch } })).toThrow()
  })

  it.each([
    { id: 'a' }, { id: ' ' }, { amount: undefined }, { amount: '7' }, { amount: -1 }, { ts: 1e20 },
    { ts: 'bad' }, { category: null }, { account: false }, { note: [] }, { kind: 'unknown' },
    { kind: 'budget', budget: '购物', dir: 'other' }, { kind: 'income', account: '' },
    { kind: 'transfer', from: '备用金', to: '备用金' },
    { kind: 'fixed', item: '物业费', periodKey: '2026-13', paid: false },
    { kind: 'fixed', item: '物业费', periodKey: '2026-01', paid: 1 },
  ])('rejects the entire file for invalid row %#', patch => {
    expect(() => parse({ records: [row, { ...row, id: 'b', ...patch }] })).toThrow()
  })
})
