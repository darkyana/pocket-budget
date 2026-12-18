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

  async function expectRejected(file: unknown) {
    disk.value = structuredClone(original)
    await useApp.getState().init()
    disk.put.mockClear()
    const before = useApp.getState()
    await expect(before.importVoucher(JSON.stringify(file))).rejects.toThrow('不是有效的口袋账房凭证文件')
    expect(useApp.getState()).toEqual(before)
    expect(useApp.getState().records).toBe(before.records)
    expect(useApp.getState().settings).toBe(before.settings)
    await Promise.resolve()
    expect(disk.put).not.toHaveBeenCalled()
    await useApp.getState().init()
    expect(useApp.getState().records).toEqual(original.records)
    expect(useApp.getState().settings).toEqual(before.settings)
    expect(disk.value).toEqual(original)
  }

  it.each([undefined, null, '4', true, 0, -1, 1.5])('rejects schemaVersion %s without replacing the ledger', async (schemaVersion) => {
    await expectRejected({ ...backup, schemaVersion })
  })

  it.each([undefined, null, 'invalid', 1, true, [], ['invalid']].map(settings => ({ settings })))(
    'rejects settings $settings without replacing the ledger',
    async ({ settings }) => {
      await expectRejected({ ...backup, settings })
    },
  )

  it('replaces records and settings on valid import and reload', async () => {
    disk.value = structuredClone(original)
    await useApp.getState().init()
    await useApp.getState().importVoucher(JSON.stringify(backup))
    expect(useApp.getState().records).toEqual(replacement.records)
    expect(useApp.getState().settings).toEqual(replacement.settings)
    await useApp.getState().init()
    expect(disk.value).toEqual(replacement)
    expect(useApp.getState().records).toEqual(replacement.records)
    expect(useApp.getState().settings.lastAccount).toBeUndefined()
  })

  it('rejects broken rows, duplicate IDs and invalid budgets before writing', async () => {
    await expectRejected({ ...backup, records: [backup.records[0], null] })
    await expectRejected({ ...backup, records: [...backup.records, ...backup.records] })
    await expectRejected({ ...backup, settings: { ...backup.settings, budgets: true } })
  })

  it('leaves memory and storage intact after read or commit failure', async () => {
    disk.value = structuredClone(original)
    await useApp.getState().init()
    const before = useApp.getState()
    disk.put.mockClear()
    const file = new Blob()
    vi.spyOn(file, 'arrayBuffer').mockRejectedValueOnce(new Error('read'))
    await expect(before.importVoucher(file)).rejects.toThrow('无法读取')
    expect(disk.put).not.toHaveBeenCalled()
    disk.put.mockRejectedValueOnce(new Error('abort'))
    await expect(before.importVoucher(JSON.stringify(backup))).rejects.toThrow('保存失败')
    expect(useApp.getState()).toEqual(before)
    expect(disk.value).toEqual(original)
    await before.init()
    expect(useApp.getState().settings).toEqual(before.settings)
    expect(useApp.getState().records).toEqual(original.records)
  })

  it('locks before reading and releases the lock on failure', async () => {
    const file = new Blob()
    let fail!: () => void
    vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise((_, reject) => { fail = reject }))
    const { importVoucher } = useApp.getState()
    const pending = importVoucher(file)
    await expect(importVoucher(file)).rejects.toThrow('处理中')
    expect(file.arrayBuffer).toHaveBeenCalledTimes(1)
    fail()
    await expect(pending).rejects.toThrow('无法读取')
    expect(useApp.getState().importing).toBe(false)
  })

  it('drains earlier writes and publishes only after the replacement commits', async () => {
    disk.value = structuredClone(original)
    await useApp.getState().init()
    disk.put.mockClear()
    const commits: Array<() => void> = []
    const hold = async (_store: string, value: unknown) => new Promise<void>(resolve => {
      commits.push(() => {
        disk.value = structuredClone(value)
        resolve()
      })
    })
    disk.put.mockImplementationOnce(hold).mockImplementationOnce(hold)
    useApp.getState().clearRecords()
    const before = useApp.getState()
    const pending = before.importVoucher(JSON.stringify(backup))
    expect(() => before.factoryReset()).toThrow('正在导入')
    await expect(before.importVoucher(JSON.stringify(backup))).rejects.toThrow('处理中')
    expect(disk.put).toHaveBeenCalledTimes(1)
    commits[0]()
    await vi.waitFor(() => expect(commits).toHaveLength(2))
    expect(useApp.getState().records).toEqual([])
    expect(useApp.getState().settings).toEqual(before.settings)
    expect(useApp.getState().importing).toBe(true)
    commits[1]()
    await pending
    expect(useApp.getState().importing).toBe(false)
    expect(useApp.getState().records).toEqual(replacement.records)
    expect(disk.value).toEqual(replacement)
    await before.init()
    expect(useApp.getState().records).toEqual(replacement.records)
  })
})
