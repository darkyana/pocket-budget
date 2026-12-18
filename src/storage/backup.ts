import type { PersistedState } from '../core/types'
import { migrate } from './migrate'

type Fields = Record<string, unknown>

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('不是有效的口袋账房凭证文件')
}

function object(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function name(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function money(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(Math.round(value * 100))
}

function positive(value: unknown) {
  return money(value) && value > 0
}

function day(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function checkLegacy(settings: Fields, events: unknown[], version: number) {
  check(!('budgets' in settings) && !('fixedExpenses' in settings))
  check(Array.isArray(settings.pools) && Array.isArray(settings.commitments))
  for (const pool of settings.pools) check(object(pool) && positive(pool.weekAllow))
  for (const row of events) {
    check(object(row))
    switch (row.kind) {
      case 'commitment':
        if (version === 1) {
          check(!('periodKey' in row) && typeof row.monthKey === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(row.monthKey))
        } else {
          check(!('monthKey' in row))
        }
        break
      case 'pool':
        check(name(row.pool) && !('budget' in row))
        break
      case 'rhythm':
      case 'transfer':
        break
      default:
        check(false)
    }
  }
}

function checkSettings(s: unknown) {
  check(object(s))
  check(object(s.dayPlans) && name(s.dayType) && Object.hasOwn(s.dayPlans, s.dayType))
  for (const [key, buckets] of Object.entries(s.dayPlans)) {
    check(name(key) && Array.isArray(buckets))
    for (const b of buckets) check(object(b) && name(b.name) && positive(b.expect))
  }
  check(Array.isArray(s.budgets) && Array.isArray(s.fixedExpenses))
  for (const b of s.budgets) check(object(b) && name(b.name) && positive(b.month))
  for (const f of s.fixedExpenses) {
    check(object(f) && name(f.name) && positive(f.amount))
    check(f.cycle === undefined || f.cycle === 'monthly' || f.cycle === 'yearly')
  }
  check(Array.isArray(s.accounts) && s.accounts.every(name))
  check(s.lastAccount === undefined || typeof s.lastAccount === 'string')
  check(s.lastTransferTo === undefined || typeof s.lastTransferTo === 'string')
  check(s.dayTypeSetFor === undefined || day(s.dayTypeSetFor))
  const ratio = s.routineSpendRatio
  check(ratio === undefined || (typeof ratio === 'number' && ratio >= 0 && ratio <= 1))
  check(Array.isArray(s.anchors))
  const anchors = new Set<string>()
  for (const a of s.anchors) {
    check(object(a) && name(a.account) && day(a.day) && money(a.amount))
    const key = JSON.stringify([a.account, a.day])
    check(!anchors.has(key))
    anchors.add(key)
  }
}

function checkRecords(records: unknown[], version: number) {
  const ids = new Set<string>()
  for (const r of records) {
    check(object(r) && name(r.id) && !ids.has(r.id))
    ids.add(r.id)
    check(typeof r.ts === 'number' && Number.isSafeInteger(r.ts) && Number.isFinite(new Date(r.ts).getTime()))
    check(positive(r.amount))
    if (r.kind !== 'fixed') check(typeof r.note === 'string')
    if (r.kind !== 'transfer') check(r.account === undefined || r.account === '' || name(r.account))
    switch (r.kind) {
      case 'routine':
        check(name(r.category))
        break
      case 'budget':
        check((r.budget === '' || name(r.budget)) && (r.dir === 'out' || r.dir === 'in'))
        break
      case 'fixed':
        check(name(r.item) && typeof r.paid === 'boolean')
        check(typeof r.periodKey === 'string' && /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(r.periodKey))
        break
      case 'transfer':
        check(name(r.from) && name(r.to) && r.from.trim() !== r.to.trim())
        break
      case 'income':
        check(version >= 4 && name(r.account))
        break
      default:
        check(false)
    }
  }
}

export function importBackup(value: unknown, format: string): PersistedState {
  check(object(value) && value.format === format)
  const { schemaVersion, settings, exported_at } = value
  check(typeof schemaVersion === 'number' && Number.isSafeInteger(schemaVersion) && schemaVersion > 0)
  check(typeof exported_at === 'string' && day(exported_at.slice(0, 10)) && Number.isFinite(Date.parse(exported_at)))
  check(object(settings))
  check(!('records' in value && 'events' in value))
  const records = 'records' in value ? value.records : value.events
  check(Array.isArray(records))
  if (schemaVersion <= 2) {
    check('events' in value)
    checkLegacy(settings, records, schemaVersion)
  }
  if (schemaVersion >= 4 || 'anchors' in settings) check(Array.isArray(settings.anchors))
  const state = migrate({ schemaVersion, settings, records })
  checkSettings(state.settings)
  checkRecords(state.records, schemaVersion)
  return state
}
