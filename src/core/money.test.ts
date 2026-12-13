import { describe, expect, it } from 'vitest'
import { cmpMoney, dayOutflow, incomeTotal, roundMoney, sameMoney, scaleMoney, subMoney, sumMoney, toFen } from './derive'
import type { MoneyRecord } from './types'

describe('分', () => {
  it('sums and compares in fen so a displayed 0.00 difference is zero', () => {
    expect(0.1 + 0.2).not.toBe(0.3)
    expect(sumMoney([0.1, 0.2])).toBe(0.3)
    expect(sumMoney(Array.from({ length: 100 }, () => 0.01))).toBe(1)
    expect(sameMoney(0.1 + 0.2, 0.3)).toBe(true)
    expect(subMoney(0.3, 0.1 + 0.2)).toBe(0)
    expect(cmpMoney(0.3, 0.304)).toBe(0)
    expect(cmpMoney(0.31, 0.3)).toBe(1)
    expect(sameMoney(0.3, 0.304)).toBe(true)
    expect(sameMoney(0.3, 0.305)).toBe(false)
  })

  it('rounds half a fen away from zero and round-trips integer fen', () => {
    expect(roundMoney(1.005)).toBe(1.01)
    expect(roundMoney(-0.005)).toBe(-0.01)
    expect(roundMoney(0.004)).toBe(0)
    expect(roundMoney(-0.004)).toBe(0)
    expect(roundMoney(Number.NaN)).toBe(0)
    expect(scaleMoney(100, 1 / 12)).toBe(8.33)
    expect(scaleMoney(10, 1 / 4)).toBe(2.5)
    expect(scaleMoney(-10, 1 / 4)).toBe(-2.5)
    let bad = 0
    for (let fen = -200_000; fen <= 200_000; fen++) if (toFen(fen / 100) !== fen) bad += 1
    expect(bad).toBe(0)
  })

  it('accumulates outflow and income in fen', () => {
    const ts = new Date(2026, 11, 2, 9).getTime()
    const records: MoneyRecord[] = [
      { id: 'a', ts, kind: 'routine', category: '宠物粮', amount: 0.1, note: '', account: '储蓄卡' },
      { id: 'b', ts, kind: 'routine', category: '宠物粮', amount: 0.2, note: '', account: '储蓄卡' },
      { id: 'c', ts, kind: 'budget', budget: '宠物粮', dir: 'in', amount: 0.1, note: '', account: '储蓄卡' },
      { id: 'd', ts, kind: 'income', account: '储蓄卡', amount: 0.1, note: '' },
      { id: 'e', ts: ts + 1, kind: 'income', account: '储蓄卡', amount: 0.2, note: '' },
    ]
    expect(dayOutflow(records)).toBe(0.2)
    expect(incomeTotal(records)).toBe(0.3)
  })
})
