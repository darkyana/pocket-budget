import type { MoneyRecord } from './types'
import { dayKeyOf } from './time'

export function recordMatches(record: MoneyRecord, account: string, categories: string[]): boolean {
  if (account) {
    if ('account' in record && record.account) {
      if (record.account !== account) return false
    } else if (record.kind === 'transfer') {
      if (record.from !== account && record.to !== account) return false
    } else {
      return false
    }
  }
  if (categories.length === 0) return true
  if (record.kind === 'routine') return categories.includes(`routine:${record.category}`)
  if (record.kind === 'budget') return categories.includes(`budget:${record.budget}`)
  return categories.includes(record.kind)
}

export function filterRecords(records: MoneyRecord[], dates: { from: string; to: string } = { from: '', to: '' }): MoneyRecord[] {
  if (!dates.from && !dates.to) return records
  if (!dates.from || !dates.to || dates.from > dates.to) throw new Error('请选择完整且有效的日期范围')
  return records.filter((record) => {
    const day = dayKeyOf(record.ts)
    return day >= dates.from && day <= dates.to
  })
}
