import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useApp } from './store'
import { freshState } from '../storage/migrate'
import { loadState } from '../storage/db'
import type { MoneyRecord } from '../core/types'

const disk = vi.hoisted(() => ({ value: undefined as unknown }))

vi.mock('idb', () => ({
  openDB: async () => ({
    get: async () => structuredClone(disk.value),
    put: async (_store: string, value: unknown) => { disk.value = structuredClone(value) },
  }),
}))

const record: MoneyRecord = {
  id: 'a',
  ts: new Date(2026, 11, 1, 12).getTime(),
  kind: 'routine',
  category: '宠物粮',
  amount: 20,
  note: '',
  account: '储蓄卡',
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0))
  disk.value = freshState()
  useApp.setState({ ...freshState(), ready: false })
})

afterEach(() => vi.useRealTimers())

describe('对账锚点', () => {
  it('同一账户同一天后来的金额替换先前的，零和负数都保留', async () => {
    useApp.getState().addRhythm('宠物粮', 20, '', '储蓄卡', '2026-12-01')
    const records = useApp.getState().records
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 8000)
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 7900)
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-02', 0)
    useApp.getState().setReconciliationAnchor('备用金', '2026-12-01', -20)

    const anchors = [
      { account: '储蓄卡', day: '2026-12-01', amount: 7900 },
      { account: '储蓄卡', day: '2026-12-02', amount: 0 },
      { account: '备用金', day: '2026-12-01', amount: -20 },
    ]
    expect(useApp.getState().settings.anchors).toEqual(anchors)
    expect(useApp.getState().records).toEqual(records)
    const saved = await loadState()
    expect(saved.schemaVersion).toBe(4)
    expect(saved.settings.anchors).toEqual(anchors)
    expect(saved.records).toEqual(records)
  })

  it('写入的金额收到分', () => {
    useApp.getState().addIncome('储蓄卡', 0.1 + 0.2, '', '2026-12-01')
    expect(useApp.getState().records.at(-1)?.amount).toBe(0.3)
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 0.1 + 0.2)
    useApp.getState().setReconciliationAnchor('备用金', '2026-12-01', 1.005)
    useApp.getState().setReconciliationAnchor('现金', '2026-12-01', -0.005)
    expect(useApp.getState().settings.anchors).toEqual([
      { account: '储蓄卡', day: '2026-12-01', amount: 0.3 },
      { account: '备用金', day: '2026-12-01', amount: 1.01 },
      { account: '现金', day: '2026-12-01', amount: -0.01 },
    ])
  })

  it('非有限金额不写入', () => {
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 8000)
    const before = useApp.getState().settings
    expect(() => useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', Number.NaN)).toThrow('金额必须是有限数字')
    expect(() => useApp.getState().setReconciliationAnchor('备用金', '2026-12-02', Number.POSITIVE_INFINITY)).toThrow('金额必须是有限数字')
    expect(useApp.getState().settings).toBe(before)
    expect(before.anchors).toEqual([{ account: '储蓄卡', day: '2026-12-01', amount: 8000 }])
  })

  it('清除某一天的锚点；没有这条时不动', async () => {
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 8000)
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-02', 7900)
    useApp.getState().setReconciliationAnchor('备用金', '2026-12-01', 100)
    useApp.getState().clearReconciliationAnchor('储蓄卡', '2026-12-01')
    const kept = [
      { account: '储蓄卡', day: '2026-12-02', amount: 7900 },
      { account: '备用金', day: '2026-12-01', amount: 100 },
    ]
    expect(useApp.getState().settings.anchors).toEqual(kept)
    const before = useApp.getState().settings
    useApp.getState().clearReconciliationAnchor('储蓄卡', '2026-12-01')
    useApp.getState().clearReconciliationAnchor('现金', '2026-12-03')
    expect(useApp.getState().settings).toBe(before)
    expect((await loadState()).settings.anchors).toEqual(kept)
  })

  it('清空流水留下锚点', async () => {
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 8000)
    useApp.setState({ records: [record] })
    useApp.getState().clearRecords()
    expect(useApp.getState().records).toEqual([])
    expect(useApp.getState().settings.anchors).toEqual([{ account: '储蓄卡', day: '2026-12-01', amount: 8000 }])
    const saved = await loadState()
    expect(saved.records).toEqual([])
    expect(saved.settings.anchors).toEqual([{ account: '储蓄卡', day: '2026-12-01', amount: 8000 }])
  })

  it('恢复出厂后没有锚点', async () => {
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 8000)
    useApp.setState({ records: [record] })
    useApp.getState().factoryReset()
    expect(useApp.getState().records).toEqual([])
    expect(useApp.getState().settings.anchors).toEqual([])
    expect(useApp.getState().settings.accounts).toEqual(['现金', '储蓄卡', '备用金'])
    const saved = await loadState()
    expect(saved.records).toEqual([])
    expect(saved.settings.anchors).toEqual([])
  })

  it('账户仍有流水时拒绝删除，锚点不动', () => {
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 8000)
    useApp.getState().setReconciliationAnchor('备用金', '2026-12-01', 100)
    useApp.setState({ records: [record] })
    const anchors = useApp.getState().settings.anchors
    expect(() => useApp.getState().removeAccount('储蓄卡')).toThrow('「储蓄卡」还有 1 笔流水')
    expect(useApp.getState().settings.accounts).toContain('储蓄卡')
    expect(useApp.getState().settings.anchors).toEqual(anchors)
    expect(useApp.getState().records).toEqual([record])
  })

  it('没有流水的账户连同它的锚点一起删掉，其他账户的锚点留下', async () => {
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-01', 8000)
    useApp.getState().setReconciliationAnchor('储蓄卡', '2026-12-02', 7900)
    useApp.getState().setReconciliationAnchor('备用金', '2026-12-01', 100)
    useApp.getState().removeAccount('储蓄卡')
    expect(useApp.getState().settings.accounts).not.toContain('储蓄卡')
    expect(useApp.getState().settings.anchors).toEqual([{ account: '备用金', day: '2026-12-01', amount: 100 }])
    expect((await loadState()).settings.anchors).toEqual([{ account: '备用金', day: '2026-12-01', amount: 100 }])
  })
})
