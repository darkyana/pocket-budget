import type { MoneyRecord } from './types'
import { effectiveRecords, groupByDay, incomeTotal } from './derive'
import { filterRecords, recordMatches } from './recordsFilter'
import { dayKeyOf } from './time'

export interface ReconciliationDay {
  dayKey: string
  records: MoneyRecord[]
  outflow: number
  income: number | null
  closing: number | null
  anchor: number | null
  gap: number | null
}

export interface FeedDay extends ReconciliationDay {
  reconciled: boolean
}

type Anchor = { account: string; day: string; amount: number }

function hitsAccount(record: MoneyRecord, account: string): boolean {
  if (record.kind === 'transfer') return record.from === account || record.to === account
  return record.account === account
}

function signedMovement(record: MoneyRecord, account: string): number {
  if (record.kind === 'routine' || record.kind === 'fixed') return -record.amount
  if (record.kind === 'budget') return record.dir === 'out' ? -record.amount : record.amount
  if (record.kind === 'income') return record.account === account ? record.amount : 0
  let delta = 0
  if (record.from === account) delta -= record.amount
  if (record.to === account) delta += record.amount
  return delta
}

function outflowOf(records: MoneyRecord[]): number {
  return records.reduce((sum, record) => {
    if (record.kind === 'routine') return sum + record.amount
    if (record.kind === 'budget') return sum + (record.dir === 'out' ? record.amount : -record.amount)
    if (record.kind === 'fixed') return sum + record.amount
    return sum
  }, 0)
}

function shiftDay(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number)
  return dayKeyOf(new Date(year, month - 1, day + days))
}

function enumerateDays(start: string, end: string): string[] {
  const days: string[] = []
  let day = start
  while (day <= end) {
    days.push(day)
    const next = shiftDay(day, 1)
    if (next <= day) break
    day = next
  }
  return days
}

export function reconciliationDays(
  account: string,
  records: MoneyRecord[],
  anchors: Anchor[],
  dates: { from: string; to: string },
  today: Date,
): ReconciliationDay[] {
  if ((dates.from || dates.to) && (!dates.from || !dates.to || dates.from > dates.to)) {
    throw new Error('请选择完整且有效的日期范围')
  }

  const anchorByDay = new Map<string, number>()
  for (const item of anchors) {
    if (item.account === account) anchorByDay.set(item.day, item.amount)
  }
  const sortedAnchors = [...anchorByDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))

  const movementByDay = new Map<string, number>()
  const recordsByDay = new Map<string, MoneyRecord[]>()
  for (const record of effectiveRecords(records)) {
    if (!hitsAccount(record, account)) continue
    const day = dayKeyOf(record.ts)
    const list = recordsByDay.get(day)
    if (list) list.push(record)
    else recordsByDay.set(day, [record])
    movementByDay.set(day, (movementByDay.get(day) ?? 0) + signedMovement(record, account))
  }
  for (const list of recordsByDay.values()) list.sort((a, b) => b.ts - a.ts)

  const activityDays = [...new Set([...recordsByDay.keys(), ...anchorByDay.keys()])].sort()
  const activity = new Set(activityDays)
  const todayKey = dayKeyOf(today)
  const latestActivity = activityDays[activityDays.length - 1]
  const capEnd = latestActivity === undefined || latestActivity < todayKey ? todayKey : latestActivity

  let rangeStart = todayKey
  let rangeEnd = capEnd
  if (!dates.from && !dates.to) {
    rangeStart = activityDays[0] ?? todayKey
  } else {
    rangeEnd = dates.to < capEnd ? dates.to : capEnd
    if (dates.from > rangeEnd) return []
    rangeStart = dates.from
  }

  const movementsAfterThrough = (afterDay: string, throughDay: string) => {
    let sum = 0
    for (const [day, amount] of movementByDay) {
      if (day > afterDay && day <= throughDay) sum += amount
    }
    return sum
  }

  const closingOf = (day: string): number | null => {
    const first = sortedAnchors[0]
    if (!first) return null
    const [firstDay, firstAmount] = first
    if (day < firstDay) return firstAmount - movementsAfterThrough(day, firstDay)
    let previous: [string, number] | null = null
    for (const anchor of sortedAnchors) {
      if (anchor[0] >= day) break
      previous = anchor
    }
    if (!previous) return firstAmount
    return previous[1] + movementsAfterThrough(previous[0], day)
  }

  return enumerateDays(rangeStart, rangeEnd)
    .filter((day) => day <= todayKey || activity.has(day))
    .reverse()
    .map((dayKey) => {
      const rows = recordsByDay.get(dayKey) ?? []
      const closing = closingOf(dayKey)
      const anchor = anchorByDay.get(dayKey) ?? null
      const earlierAnchor = sortedAnchors.some(([anchorDay]) => anchorDay < dayKey)
      const gap = anchor !== null && earlierAnchor && closing !== null && anchor !== closing ? anchor - closing : null
      return { dayKey, records: rows, outflow: outflowOf(rows), income: incomeTotal(rows), closing, anchor, gap }
    })
}

export function latestGapDay(days: ReadonlyArray<Pick<ReconciliationDay, 'dayKey' | 'gap'>>): string | null {
  let latest: string | null = null
  for (const day of days) {
    if (day.gap === null) continue
    if (latest === null || day.dayKey > latest) latest = day.dayKey
  }
  return latest
}

export function footerLabels(day: Pick<ReconciliationDay, 'closing' | 'anchor' | 'gap'>): string[] {
  const labels: string[] = []
  if (day.closing !== null) labels.push('日终余额')
  if (day.anchor !== null) labels.push('对账锚点')
  if (day.gap !== null) labels.push('对账差额')
  if (day.anchor === null) labels.push('记下日终余额')
  else labels.push('修改', '清除')
  return labels
}

export function gapNotice(days: ReadonlyArray<Pick<ReconciliationDay, 'dayKey' | 'gap'>>): string | null {
  return latestGapDay(days) === null ? null : '有对账差额。立即跳转'
}

export function feedDays(
  records: MoneyRecord[],
  account: string,
  categories: string[],
  anchors: Anchor[],
  dates: { from: string; to: string },
  today: Date,
  reconciliationView: boolean,
): FeedDay[] {
  if (account && categories.length === 0 && reconciliationView) {
    return reconciliationDays(account, records, anchors, dates, today).map((day) => ({ ...day, reconciled: true }))
  }
  const visible = filterRecords(effectiveRecords(records), dates).filter((record) => recordMatches(record, account, categories))
  return groupByDay(visible).map((group) => ({
    dayKey: group.dayKey,
    records: group.records,
    outflow: group.outflow,
    income: group.income,
    closing: null,
    anchor: null,
    gap: null,
    reconciled: false,
  }))
}
