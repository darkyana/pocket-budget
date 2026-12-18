import { create } from 'zustand'
import { SCHEMA_VERSION, type ExpenseCycle, type MoneyRecord, type PersistedState, type Settings } from '../core/types'
import { effectiveRecords, expensePeriodKey, renameRecordAnchor, roundMoney, sameMoney, syncedDayType, withAccount } from '../core/derive'
import { timestampOf, validateRecordDate } from '../core/time'
import { freshState } from '../storage/migrate'
import { loadState, requestPersistence, saveState } from '../storage/db'
import { parseVoucher } from '../storage/voucher'

export type Tab = 'today' | 'records' | 'settings'

export type Overlay = 'quickRetro'

let seq = 0
const uid = () => `${Date.now().toString(36)}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`

type LedgerChange = Partial<Pick<AppState, 'records' | 'settings'>>
const pendingWrites = new Set<Promise<void>>()
let initializing: Promise<void> | undefined

function editLedger(change: LedgerChange | ((state: AppState) => LedgerChange)) {
  if (useApp.getState().importing) throw new Error('正在导入，请稍后再试')
  useApp.setState(change)
  const { settings, records } = useApp.getState()
  const write = saveState({ schemaVersion: SCHEMA_VERSION, settings, records })
  pendingWrites.add(write)
  void write.catch((err) => console.error('落盘失败', err)).finally(() => pendingWrites.delete(write))
}

async function readBackup(file: Blob) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw new Error('无法读取备份文件')
  }
}

function requireAccount(account: string): string {
  const acct = account.trim()
  if (!acct) throw new Error('账户不能为空')
  return acct
}

function withUsedAccount(settings: Settings, account: string): Settings {
  const next = withAccount(settings, account)
  return account && next.lastAccount !== account ? { ...next, lastAccount: account } : next
}

function withTransferTo(settings: Settings, to: string): Settings {
  return to && settings.lastTransferTo !== to ? { ...settings, lastTransferTo: to } : settings
}

function validateNames(previous: { name: string }[], next: { name: string }[], scope: string) {
  const remaining = new Map<string, number>()
  const counts = new Map<string, number>()
  for (const item of previous) {
    remaining.set(item.name, (remaining.get(item.name) ?? 0) + 1)
    const name = item.name.trim()
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const nextCounts = new Map<string, number>()
  for (const item of next) {
    const unchanged = remaining.get(item.name) ?? 0
    if (unchanged > 0) remaining.set(item.name, unchanged - 1)
    else {
      item.name = item.name.trim()
      if (!item.name) throw new Error('名称不能为空')
    }
    const name = item.name.trim()
    const count = (nextCounts.get(name) ?? 0) + 1
    nextCounts.set(name, count)
    if (count > Math.max(1, counts.get(name) ?? 0)) {
      throw new Error(`「${name}」在${scope}中已存在，请使用其他名称`)
    }
  }
}

function renameCollides(matchingOld: number, alreadyNew: number) {
  return matchingOld > 0 && alreadyNew + matchingOld > Math.max(1, alreadyNew)
}

function routineRenameCollisions(dayPlans: Settings['dayPlans'], dayType: string, from: string, to: string) {
  const collisions: string[] = []
  for (const [otherType, buckets] of Object.entries(dayPlans)) {
    if (otherType === dayType) continue
    let matchingOld = 0
    let alreadyNew = 0
    for (const bucket of buckets) {
      const trimmed = bucket.name.trim()
      if (trimmed === from) matchingOld += 1
      else if (trimmed === to) alreadyNew += 1
    }
    if (renameCollides(matchingOld, alreadyNew)) collisions.push(otherType)
  }
  return collisions
}

function validateSettings(previous: Settings, next: Settings) {
  for (const [dayType, buckets] of Object.entries(next.dayPlans)) {
    if (!Object.hasOwn(previous.dayPlans, dayType) && !['工作日', '周末日'].includes(dayType)) {
      throw new Error('新日型仅支持工作日和周末日')
    }
    validateNames(previous.dayPlans[dayType] ?? [], buckets, dayType)
  }
  validateNames(previous.budgets, next.budgets, '预算')
}

interface AppState {
  ready: boolean
  settings: Settings
  records: MoneyRecord[]
  tab: Tab
  overlay: Overlay | null
  retroFocus: 'budget' | null
  pendingCatTokens: string[]
  pendingAccount: string
  init(): Promise<void>
  addRhythm(category: string, amount: number, note: string, account: string, date: string): void
  addBudgetEntry(budget: string, dir: 'out' | 'in', amount: number, note: string, account: string, date: string): void
  markFixedExpensePaid(name: string, payment: { account: string; date: string }): void
  addTransfer(from: string, to: string, amount: number, note: string, date: string): void
  addIncome(account: string, amount: number, note: string, date: string): void
  editRecord(id: string, patch: { amount: number; note: string; account: string; date: string; from?: string; to?: string }): void
  saveEntryRecord(
    id: string,
    next: {
      kind: 'routine' | 'budget'
      category?: string
      budget?: string
      dir: 'out' | 'in'
      amount: number
      note: string
      account: string
      date: string
    },
  ): void
  editFixedExpense(id: string, patch: { account: string; date: string }): void
  deleteRecord(id: string): void
  renameAnchor(kind: 'routine' | 'budget' | 'fixed', from: string, to: string): void
  goTab(tab: Tab): void
  openQuickRetro(focus?: 'budget'): void
  consumeRetroFocus(): 'budget' | null
  closeOverlay(): void
  jumpToRecords(tokens: string[], account?: string): void
  clearPendingCats(): void
  updateSettings(mutate: (draft: Settings) => void): void
  removeAccount(name: string): void
  setReconciliationAnchor(account: string, day: string, amount: number): void
  clearReconciliationAnchor(account: string, day: string): void
  saveRoutine(dayType: string, index: number, next: Settings['dayPlans'][string][number]): string
  saveBudget(index: number, next: Settings['budgets'][number]): void
  clearRecords(): void
  factoryReset(): void
  importing: boolean
  importVoucher(source: string | Blob): Promise<void>
}

export const useApp = create<AppState>()((set, get) => ({
  ready: false,
  importing: false,
  settings: freshState().settings,
  records: [],
  tab: 'today',
  overlay: null,
  retroFocus: null,
  pendingCatTokens: [],
  pendingAccount: '',

  async init() {
    if (get().importing) throw new Error('正在导入，请稍后再试')
    initializing ??= loadState().then(async (state) => {
      await requestPersistence()
      set({ ready: true, settings: syncedDayType(state.settings, new Date()), records: state.records })
    }).finally(() => { initializing = undefined })
    await initializing
  },

  addRhythm(category, amount, note, account, date) {
    validateRecordDate(date)
    const acct = requireAccount(account)
    const e: MoneyRecord = {
      id: uid(),
      ts: timestampOf(date),
      kind: 'routine',
      category,
      amount: roundMoney(amount),
      note,
      account: acct,
    }
    editLedger((s) => ({ records: [...s.records, e], settings: withUsedAccount(s.settings, acct) }))
  },

  addBudgetEntry(budget, dir, amount, note, account, date) {
    validateRecordDate(date)
    const acct = requireAccount(account)
    const e: MoneyRecord = {
      id: uid(),
      ts: timestampOf(date),
      kind: 'budget',
      budget,
      dir,
      amount: roundMoney(amount),
      note,
      account: acct,
    }
    editLedger((s) => ({ records: [...s.records, e], settings: withUsedAccount(s.settings, acct) }))
  },

  markFixedExpensePaid(name, payment) {
    validateRecordDate(payment.date)
    const acct = requireAccount(payment.account)
    const c = get().settings.fixedExpenses.find((x) => x.name === name)
    if (!c) return
    const cycle: ExpenseCycle = c.cycle ?? 'monthly'
    const ts = timestampOf(payment.date)
    const periodKey = expensePeriodKey(new Date(ts), cycle)
    const e: MoneyRecord = {
      id: uid(),
      ts,
      kind: 'fixed',
      item: name,
      amount: roundMoney(c.amount),
      periodKey,
      paid: true,
      account: acct,
    }
    editLedger((s) => {
      const records = s.records.filter((r) => r.kind !== 'fixed' || r.item !== name || r.periodKey !== periodKey)
      return { records: [...records, e], settings: withUsedAccount(s.settings, acct) }
    })
  },

  addTransfer(from, to, amount, note, date) {
    validateRecordDate(date)
    const e: MoneyRecord = { id: uid(), ts: timestampOf(date), kind: 'transfer', from, to, amount: roundMoney(amount), note }
    editLedger((s) => ({
      records: [...s.records, e],
      settings: withTransferTo(withUsedAccount(withAccount(s.settings, to), from), to),
    }))
  },

  addIncome(account, amount, note, date) {
    validateRecordDate(date)
    const acct = requireAccount(account)
    const e: MoneyRecord = { id: uid(), ts: timestampOf(date), kind: 'income', account: acct, amount: roundMoney(amount), note }
    editLedger((s) => ({ records: [...s.records, e], settings: withUsedAccount(s.settings, acct) }))
  },

  editRecord(id, patch) {
    validateRecordDate(patch.date)
    editLedger((s) => {
      let settings = s.settings
      const records = s.records.map((e): MoneyRecord => {
        if (e.id !== id || e.kind === 'fixed') return e
        if (e.kind === 'transfer') {
          return {
            ...e,
            amount: roundMoney(patch.amount),
            note: patch.note,
            ts: timestampOf(patch.date, new Date(e.ts)),
            from: patch.from?.trim() ?? e.from,
            to: patch.to?.trim() ?? e.to,
          }
        }
        const acct = requireAccount(patch.account)
        if (e.kind === 'income') settings = withAccount(settings, acct)
        return {
          ...e,
          amount: roundMoney(patch.amount),
          note: patch.note,
          ts: timestampOf(patch.date, new Date(e.ts)),
          account: acct,
        }
      })
      return { records, settings }
    })
  },

  saveEntryRecord(id, next) {
    validateRecordDate(next.date)
    const acct = requireAccount(next.account)
    editLedger((s) => ({
      records: s.records.map((e): MoneyRecord => {
        if (e.id !== id || (e.kind !== 'routine' && e.kind !== 'budget')) return e
        const ts = timestampOf(next.date, new Date(e.ts))
        return next.kind === 'routine'
          ? { id: e.id, ts, kind: 'routine', category: next.category ?? '', amount: roundMoney(next.amount), note: next.note, account: acct }
          : { id: e.id, ts, kind: 'budget', budget: next.budget ?? '', dir: next.dir, amount: roundMoney(next.amount), note: next.note, account: acct }
      }),
    }))
  },

  editFixedExpense(id, patch) {
    validateRecordDate(patch.date)
    const acct = requireAccount(patch.account)
    const s = get()
    const payment = effectiveRecords(s.records).find((e) => e.id === id)
    if (!payment || payment.kind !== 'fixed') return
    const ts = timestampOf(patch.date, new Date(payment.ts))
    const cycle = s.settings.fixedExpenses.find((c) => c.name === payment.item)?.cycle ?? 'monthly'
    const periodKey = expensePeriodKey(new Date(ts), cycle)
    if (effectiveRecords(s.records).some((e) => e.kind === 'fixed' && e.id !== id && e.item === payment.item && e.periodKey === periodKey)) {
      throw new Error('该期间已有付款，请选择其他付款日期')
    }
    const records = s.records.filter((e) => e.kind !== 'fixed' || e.item !== payment.item || (e.periodKey !== payment.periodKey && e.periodKey !== periodKey))
    records.push({ ...payment, ts, periodKey, account: acct })
    editLedger({ records })
  },

  deleteRecord(id) {
    editLedger((s) => {
      const payment = effectiveRecords(s.records).find((e) => e.id === id && e.kind === 'fixed')
      return { records: s.records.filter((e) => payment?.kind === 'fixed'
        ? e.kind !== 'fixed' || e.item !== payment.item || e.periodKey !== payment.periodKey
        : e.id !== id) }
    })
  },

  renameAnchor(kind, from, to) {
    editLedger((s) => {
      const found = kind === 'fixed' ? s.settings.fixedExpenses.find((e) => e.name === to)?.amount : undefined
      const amount = found === undefined ? undefined : roundMoney(found)
      const records = renameRecordAnchor(s.records, kind, from, to).map((e) =>
        amount !== undefined && e.kind === 'fixed' && e.item === to && e.paid ? { ...e, amount } : e)
      return { records }
    })
  },

  goTab(tab) {
    set({ tab, overlay: null })
  },

  openQuickRetro(focus?: 'budget') {
    set({ overlay: 'quickRetro', retroFocus: focus ?? null })
  },

  consumeRetroFocus() {
    const focus = get().retroFocus
    if (focus) set({ retroFocus: null })
    return focus
  },

  closeOverlay() {
    set({ overlay: null, retroFocus: null })
  },

  jumpToRecords(tokens, account) {
    set({ tab: 'records', pendingCatTokens: tokens, pendingAccount: account ?? '' })
  },

  clearPendingCats() {
    set({ pendingCatTokens: [], pendingAccount: '' })
  },

  saveRoutine(dayType, index, next) {
    const s = get()
    const previous = s.settings.dayPlans[dayType]?.[index]
    if (!previous) throw new Error('日常不存在')
    const settings = structuredClone(s.settings)
    const name = next.name.trim()
    const oldTrimmed = previous.name.trim()
    settings.dayPlans[dayType][index] = { ...next, name, expect: roundMoney(next.expect) }
    validateSettings(s.settings, settings)
    let message = '已保存'
    if (name !== oldTrimmed) {
      const collisions = routineRenameCollisions(settings.dayPlans, dayType, oldTrimmed, name)
      if (collisions.length > 0) throw new Error(`${collisions.join('、')}已有「${name}」，这次改名未生效`)
      message = '已保存，历史流水已同步改名'
      for (const [otherType, buckets] of Object.entries(settings.dayPlans)) {
        if (otherType === dayType) continue
        for (const bucket of buckets) {
          if (bucket.name.trim() === oldTrimmed) {
            bucket.name = name
            message = '已保存，另一日型和历史流水已同步改名'
          }
        }
      }
      validateSettings(s.settings, settings)
    }
    let records = s.records
    if (name !== oldTrimmed) {
      records = renameRecordAnchor(records, 'routine', previous.name, name)
      if (previous.name !== oldTrimmed) records = renameRecordAnchor(records, 'routine', oldTrimmed, name)
    }
    editLedger({ settings, records })
    return message
  },

  saveBudget(index, next) {
    const s = get()
    const previous = s.settings.budgets[index]
    if (!previous) throw new Error('预算不存在')
    const settings = structuredClone(s.settings)
    const name = next.name.trim()
    settings.budgets[index] = { ...next, name, month: roundMoney(next.month) }
    validateSettings(s.settings, settings)
    editLedger({ settings, records: renameRecordAnchor(s.records, 'budget', previous.name, name) })
  },

  updateSettings(mutate) {
    editLedger((s) => {
      const draft = structuredClone(s.settings)
      mutate(draft)
      for (const buckets of Object.values(draft.dayPlans)) {
        for (const bucket of buckets) bucket.expect = roundMoney(bucket.expect)
      }
      for (const budget of draft.budgets) budget.month = roundMoney(budget.month)
      for (const item of draft.fixedExpenses) item.amount = roundMoney(item.amount)
      validateSettings(s.settings, draft)
      const changedAmounts = new Map(draft.fixedExpenses
        .filter((item) => s.settings.fixedExpenses.some((old) => old.name === item.name && !sameMoney(old.amount, item.amount)))
        .map((item) => [item.name, item.amount]))
      const records = s.records.map((e) => e.kind === 'fixed' && e.paid && changedAmounts.has(e.item)
        ? { ...e, amount: changedAmounts.get(e.item)! }
        : e)
      return { settings: draft, records }
    })
  },

  removeAccount(name) {
    const s = get()
    if (!s.settings.accounts.includes(name)) return
    const used = s.records.filter((e) =>
      (e.kind !== 'transfer' && e.account === name) ||
      (e.kind === 'transfer' && (e.from === name || e.to === name)),
    ).length
    if (used > 0) throw new Error(`「${name}」还有 ${used} 笔流水，先处理后再删`)
    editLedger({
      settings: {
        ...s.settings,
        accounts: s.settings.accounts.filter((a) => a !== name),
        anchors: s.settings.anchors.filter((a) => a.account !== name),
        ...(s.settings.lastAccount === name ? { lastAccount: undefined } : {}),
        ...(s.settings.lastTransferTo === name ? { lastTransferTo: undefined } : {}),
      },
    })
  },

  setReconciliationAnchor(account, day, amount) {
    if (!Number.isFinite(amount)) throw new Error('金额必须是有限数字')
    const s = get()
    const anchors = s.settings.anchors.slice()
    const index = anchors.findIndex((a) => a.account === account && a.day === day)
    const next = { account, day, amount: roundMoney(amount) }
    if (index >= 0) anchors[index] = next
    else anchors.push(next)
    editLedger({ settings: { ...s.settings, anchors } })
  },

  clearReconciliationAnchor(account, day) {
    const s = get()
    const anchors = s.settings.anchors.filter((a) => a.account !== account || a.day !== day)
    if (anchors.length === s.settings.anchors.length) return
    editLedger({ settings: { ...s.settings, anchors } })
  },

  clearRecords() {
    editLedger({ records: [] })
  },

  factoryReset() {
    const fresh = freshState()
    editLedger({ settings: fresh.settings, records: [] })
  },

  async importVoucher(source) {
    if (get().importing || initializing) throw new Error('账本正在处理中，请稍后再试')
    const previous = [...pendingWrites]
    set({ importing: true })
    try {
      const text = typeof source === 'string' ? source : await readBackup(source)
      let state: PersistedState
      try {
        state = parseVoucher(text)
      } catch {
        throw new Error('不是有效的口袋账房凭证文件')
      }
      try {
        await Promise.all(previous)
        await saveState(state)
      } catch {
        throw new Error('保存失败，请重试')
      }
      set({ settings: state.settings, records: state.records })
    } finally {
      set({ importing: false })
    }
  },
}))
