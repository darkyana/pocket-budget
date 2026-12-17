import { describe, expect, it, vi } from 'vitest'
import { sampleRecords } from '../core/sample'
import { freshState } from '../storage/migrate'
import { buildVoucher } from '../storage/voucher'
import { useApp } from './store'

const disk = vi.hoisted(() => ({
  value: undefined as unknown,
  put: vi.fn(async (_store: string, value: unknown) => { disk.value = structuredClone(value) }),
}))

vi.mock('idb', () => ({
  openDB: async () => ({ get: async () => structuredClone(disk.value), put: disk.put }),
}))

describe('backup import', () => {
  const original = { ...freshState(), records: sampleRecords(new Date(2026, 9, 23)) }
  original.settings.lastAccount = '储蓄卡'
  const replacement = { ...freshState(), records: original.records.slice(0, 1) }
  const backup = buildVoucher(replacement)

  it.each([undefined, null, '4', true, 0, -1, 1.5])('rejects schemaVersion %s without replacing the ledger', async (schemaVersion) => {
    disk.value = structuredClone(original)
    await useApp.getState().init()
    disk.put.mockClear()
    const before = useApp.getState()
    expect(() => before.importVoucher(JSON.stringify({ ...backup, schemaVersion }))).toThrow('不是有效的口袋账房凭证文件')
    expect(useApp.getState()).toBe(before)
    await Promise.resolve()
    expect(disk.put).not.toHaveBeenCalled()
    await useApp.getState().init()
    expect(useApp.getState().records).toEqual(original.records)
    expect(useApp.getState().settings).toEqual(before.settings)
    expect(disk.value).toEqual(original)
  })

  it('replaces records and settings on valid import and reload', async () => {
    disk.value = structuredClone(original)
    await useApp.getState().init()
    useApp.getState().importVoucher(JSON.stringify(backup))
    expect(useApp.getState().records).toEqual(replacement.records)
    expect(useApp.getState().settings).toEqual(replacement.settings)
    await useApp.getState().init()
    expect(disk.value).toEqual(replacement)
    expect(useApp.getState().records).toEqual(replacement.records)
    expect(useApp.getState().settings.lastAccount).toBeUndefined()
  })
})
