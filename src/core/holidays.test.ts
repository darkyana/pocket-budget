import { describe, expect, it, vi } from 'vitest'
import { isRestDay } from './holidays'
import { autoDayType, routinePace, routineToday, syncedDayType, todayDayType } from './derive'
import type { Settings } from './types'

const d = (s: string) => new Date(`${s}T12:00:00`)

describe('isRestDay 2026 法定节假日表（国办发明电〔2025〕7号）', () => {
  it('普通工作日与周末', () => {
    expect(isRestDay(d('2026-10-13'))).toBe(false)
    expect(isRestDay(d('2026-10-17'))).toBe(true)
  })

  it('法定节假日整体放假（含其间的工作日）', () => {
    expect(isRestDay(d('2026-10-01'))).toBe(true)
    expect(isRestDay(d('2026-02-17'))).toBe(true)
  })

  it('调休上班的周末不算休', () => {
    expect(isRestDay(d('2026-10-10'))).toBe(false)
    expect(isRestDay(d('2026-01-04'))).toBe(false)
  })

  it('表外日期退回朴素周末规则', () => {
    expect(isRestDay(d('2028-01-02'))).toBe(true)
    expect(isRestDay(d('2028-01-03'))).toBe(false)
  })
})

describe('calendar table coverage', () => {
  it.each([
    '2026-01-04', '2026-02-14', '2026-02-28',
    '2026-05-09', '2026-09-20', '2026-10-10',
  ])('classifies adjusted working weekend %s as a workday', date => {
    expect(isRestDay(d(date))).toBe(false)
  })

  it.each([
    ['2026-07-06', false],
    ['2026-07-11', true],
    ['2026-07-12', true],
    ['2025-01-01', false],
    ['2025-01-04', true],
    ['2025-01-05', true],
    ['2028-01-03', false],
    ['2028-01-01', true],
    ['2028-01-02', true],
  ] as const)('uses ordinary weekday/weekend rules for %s', (date, expected) => {
    expect(isRestDay(d(date))).toBe(expected)
  })

  it.each([
    ['2025-12-31', '2026-01-01', '2026-01-03', '2026-01-04'],
    ['2026-02-14', '2026-02-15', '2026-02-23', '2026-02-24'],
    ['2026-04-03', '2026-04-04', '2026-04-06', '2026-04-07'],
    ['2026-04-30', '2026-05-01', '2026-05-05', '2026-05-06'],
    ['2026-06-18', '2026-06-19', '2026-06-21', '2026-06-22'],
    ['2026-09-24', '2026-09-25', '2026-09-27', '2026-09-28'],
    ['2026-09-30', '2026-10-01', '2026-10-07', '2026-10-08'],
  ])('preserves the inclusive holiday between %s and %s through %s before %s', (before, start, end, after) => {
    expect(isRestDay(d(before))).toBe(false)
    for (const day = d(start); day <= d(end); day.setDate(day.getDate() + 1)) {
      expect(isRestDay(day), day.toDateString()).toBe(true)
    }
    expect(isRestDay(d(after))).toBe(false)
  })
})

const base: Settings = {
  dayType: '工作日',
  dayPlans: { 工作日: [], 周末日: [], 假期日: [] },
  budgets: [],
  fixedExpenses: [],
  accounts: [],
  anchors: [],
}

describe('autoDayType / todayDayType 日型推断', () => {
  it('休息日→周末日，工作日→工作日', () => {
    expect(autoDayType(d('2026-10-13'), ['工作日', '周末日'])).toBe('工作日')
    expect(autoDayType(d('2026-10-01'), ['工作日', '周末日'])).toBe('周末日')
  })

  it('日历日型不受当天指定影响', () => {
    const pinnedToHoliday: Settings = { ...base, dayType: '假期日', dayTypeSetFor: '2026-10-13' }
    expect(todayDayType(pinnedToHoliday, d('2026-10-13'))).toBe('工作日')
    expect(todayDayType(pinnedToHoliday, d('2026-10-14'))).toBe('工作日')

    const holidayPin: Settings = { ...base, dayType: '工作日', dayTypeSetFor: '2026-10-01' }
    expect(todayDayType(holidayPin, d('2026-10-01'))).toBe('周末日')

    const adjustedPin: Settings = { ...base, dayType: '周末日', dayTypeSetFor: '2026-10-10' }
    expect(todayDayType(adjustedPin, d('2026-10-10'))).toBe('工作日')
  })

  it('指定的日型已不存在时回自动', () => {
    const s: Settings = { ...base, dayType: '已删除', dayTypeSetFor: '2026-10-13' }
    expect(todayDayType(s, d('2026-10-13'))).toBe('工作日')
  })
})

describe('syncedDayType 启动对齐', () => {
  it('过期指定被清掉，dayType 对齐到自动值', () => {
    const s: Settings = { ...base, dayType: '假期日', dayTypeSetFor: '2026-10-12' }
    const out = syncedDayType(s, d('2026-10-13'))
    expect(out.dayType).toBe('工作日')
    expect(out.dayTypeSetFor).toBeUndefined()
  })

  it('当天指定在对齐时被清掉', () => {
    const s: Settings = { ...base, dayType: '假期日', dayTypeSetFor: '2026-10-13' }
    const out = syncedDayType(s, d('2026-10-13'))
    expect(out.dayType).toBe('工作日')
    expect(out.dayTypeSetFor).toBeUndefined()
  })

  it('日型已对齐时仍清掉当天指定', () => {
    const s: Settings = { ...base, dayType: '工作日', dayTypeSetFor: '2026-10-13' }
    const out = syncedDayType(s, d('2026-10-13'))
    expect(out.dayType).toBe('工作日')
    expect(out.dayTypeSetFor).toBeUndefined()
  })

  it('一致时原样返回', () => {
    const s: Settings = { ...base, dayType: '工作日' }
    expect(syncedDayType(s, d('2026-10-13'))).toBe(s)
  })
})

describe('2027 法定节假日表（国办发明电〔2026〕10号）', () => {
  it('逐日核对假期、调休和普通日期', () => {
    const holidays = new Set([
      '01-01', '01-02', '01-03',
      '02-05', '02-06', '02-07', '02-08', '02-09', '02-10', '02-11', '02-12', '02-13',
      '04-03', '04-04', '04-05', '05-01', '05-02', '05-03', '05-04', '05-05',
      '06-09', '09-15', '10-01', '10-02', '10-03', '10-04', '10-05', '10-06', '10-07',
    ])
    const work = new Set(['01-31', '02-14', '05-08', '09-26', '10-09'])
    for (let day = 1; day <= 365; day++) {
      const date = new Date(2027, 0, day, 12)
      const key = new Date(Date.UTC(2027, 0, day)).toISOString().slice(5, 10)
      const weekend = date.getDay() === 0 || date.getDay() === 6
      expect.soft(isRestDay(date), key).toBe(holidays.has(key) || (weekend && !work.has(key)))
    }
  })

  it('北京时间跨年后按当日日型选计划并累计日常额度', () => {
    vi.stubEnv('TZ', 'Asia/Shanghai')
    try {
      const settings = {
        ...base,
        dayPlans: { 工作日: [{ name: '三餐', expect: 10 }], 周末日: [{ name: '三餐', expect: 30 }] },
      }
      expect(isRestDay(new Date('2026-12-31T23:59:00+08:00'))).toBe(false)
      for (const [day, plan, amount, possible] of [
        ['01', '周末日', 30, 30], ['04', '工作日', 10, 100],
        ['30', '周末日', 30, 500], ['31', '工作日', 10, 510],
      ] as const) {
        const now = new Date(`2027-01-${day}T00:01:00+08:00`)
        expect(todayDayType(settings, now), day).toBe(plan)
        expect(routineToday([], settings, now).totalExpect, day).toBe(amount)
        expect(routinePace([], settings, now).possible, day).toBe(possible)
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
