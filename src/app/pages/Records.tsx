import { useEffect, useState } from 'react'
import { type MoneyRecord } from '../../core/types'
import { filterRecords, recordMatches } from '../../core/recordsFilter'
import { dayLabel, effectiveRecords, roundMoney } from '../../core/derive'
import { feedDays, footerLabels, gapNotice, latestGapDay, type ReconciliationDay } from '../../core/reconciliationDays'
import { useApp } from '../store'
import { DataSheet } from '../components/DataSheet'
import { FixedExpenseSheet } from '../components/FixedExpenseSheet'
import { EntrySheet, type EntryTarget } from '../components/EntrySheet'
import { Sheet } from '../components/Sheet'
import { DateFilterSheet } from '../components/DateFilterSheet'
import { CategoryFilterSheet } from '../components/CategoryFilterSheet'
import { moneyExact } from '../format'
import { keepSignedDecimal, toggleAmountSign } from '../reconciliationAmount'
import { readReconciliationView, writeReconciliationView } from '../reconciliationView'

function describe(e: MoneyRecord): { label: string; amount: string } {
  switch (e.kind) {
    case 'routine':
      return { label: `日常 · ${e.category}${e.account ? ` · ${e.account}` : ''}`, amount: moneyExact(e.amount) }
    case 'budget':
      return {
        label: `预算 · ${e.budget} ${e.dir === 'out' ? '支出' : '回血'}${e.account ? ` · ${e.account}` : ''}`,
        amount: `${e.dir === 'in' ? '+' : ''}${moneyExact(e.amount)}`,
      }
    case 'fixed':
      return {
        label: `固定支出 · ${e.item} ${e.paid ? '标记已付' : '改回未付'}${e.account ? ` · ${e.account}` : ''}`,
        amount: moneyExact(e.amount),
      }
    case 'transfer':
      return { label: `走账 · ${e.from} → ${e.to}`, amount: moneyExact(e.amount) }
    case 'income':
      return { label: `收入 · ${e.account}`, amount: moneyExact(e.amount) }
  }
}

function scrollReconciliationGapIntoView(dayKey: string) {
  const scroller = document.querySelector('.phone')
  const row = document.getElementById(`reconciliation-gap-${dayKey}`)
  if (!(scroller instanceof HTMLElement) || !row) return
  const head = scroller.querySelector('.page-head')
  const clearance = head instanceof HTMLElement ? head.getBoundingClientRect().bottom : scroller.getBoundingClientRect().top
  scroller.scrollTop += row.getBoundingClientRect().top - clearance
}

function amountClass(e: MoneyRecord): string {
  if (e.kind === 'income' || (e.kind === 'budget' && e.dir === 'in')) return 'amt-in'
  if (e.kind === 'transfer') return 'amt-transfer'
  return 'amt-out'
}

function targetOf(e: MoneyRecord): EntryTarget | null {
  if (e.kind === 'routine') return { type: 'routine', category: e.category }
  if (e.kind === 'budget') return { type: 'budget', budget: e.budget }
  if (e.kind === 'transfer') return { type: 'transfer' }
  if (e.kind === 'income') return { type: 'income' }
  return null
}

function RecordLines({ records, onEdit }: { records: MoneyRecord[]; onEdit: (id: string) => void }) {
  return records.map((e) => {
    const d = describe(e)
    return (
      <button type="button" className="feed-item" key={e.id} onClick={() => onEdit(e.id)}>
        <span>
          {d.label}
          {'note' in e && e.note ? <span className="muted small"> {e.note}</span> : null}
        </span>
        <span className={amountClass(e)}>{d.amount}</span>
      </button>
    )
  })
}

function DayHeading({ dayKey, outflow, income, now }: { dayKey: string; outflow: number; income: number | null; now: Date }) {
  return (
    <div className="day-head">
      <span>{dayLabel(dayKey, now)}</span>
      <span className="day-head-figures">
        <span>支出 {moneyExact(outflow)}</span>
        {income !== null ? <span>收入 {moneyExact(income)}</span> : null}
      </span>
    </div>
  )
}

function ReconciliationFooter({ account, day }: { account: string; day: ReconciliationDay }) {
  const setReconciliationAnchor = useApp((s) => s.setReconciliationAnchor)
  const clearReconciliationAnchor = useApp((s) => s.clearReconciliationAnchor)
  const [draft, setDraft] = useState<string | null>(null)

  const save = () => {
    if (draft === null) return
    const text = draft.trim()
    if (text === '') return
    const amount = Number(text)
    if (!Number.isFinite(amount)) return
    setReconciliationAnchor(account, day.dayKey, roundMoney(amount))
    setDraft(null)
  }

  const labels = footerLabels(day)
  const closing = day.closing
  const anchor = day.anchor
  const gap = day.gap

  return (
    <footer className="day-foot">
      {labels.includes('日终余额') && closing !== null && (
        <div className="day-foot-row">
          <span>日终余额</span>
          <span className="day-foot-figure">{moneyExact(closing)}</span>
        </div>
      )}
      {labels.includes('对账锚点') && anchor !== null && (
        <div className="day-foot-row">
          <span>对账锚点</span>
          <span className="day-foot-figure">{moneyExact(anchor)}</span>
        </div>
      )}
      {labels.includes('对账差额') && gap !== null && (
        <div className="day-foot-row" id={`reconciliation-gap-${day.dayKey}`}>
          <span>对账差额</span>
          <span className="day-foot-figure day-foot-gap">{moneyExact(gap)}</span>
        </div>
      )}
      {draft === null ? (
        labels.includes('记下日终余额') ? (
          <button type="button" className="link" onClick={() => setDraft('')}>
            记下日终余额
          </button>
        ) : (
          <div className="day-foot-actions">
            <button type="button" className="link" onClick={() => setDraft(String(day.anchor))}>
              修改
            </button>
            <button type="button" onClick={() => clearReconciliationAnchor(account, day.dayKey)}>
              清除
            </button>
          </div>
        )
      ) : (
        <form
          className="day-foot-form"
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          <div className="day-foot-amount">
            <button
              type="button"
              className={draft.startsWith('-') ? 'day-foot-sign on' : 'day-foot-sign'}
              aria-label="负号"
              aria-pressed={draft.startsWith('-')}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setDraft((value) => toggleAmountSign(value ?? ''))}
            >
              −
            </button>
            <input
              className="field"
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              value={draft}
              aria-label={day.anchor === null ? '日终余额' : '对账锚点'}
              onChange={(event) => setDraft(keepSignedDecimal(event.target.value))}
            />
          </div>
          <button type="submit" className="link">
            保存
          </button>
        </form>
      )}
    </footer>
  )
}

export function Records() {
  const settings = useApp((s) => s.settings)
  const storedRecords = useApp((s) => s.records)
  const records = effectiveRecords(storedRecords)
  const pendingCatTokens = useApp((s) => s.pendingCatTokens)
  const pendingAccount = useApp((s) => s.pendingAccount)
  const clearPendingCats = useApp((s) => s.clearPendingCats)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const [accountFilter, setAccountFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [catFilter, setCatFilter] = useState<string[]>([])
  const [reconciliationChoice, setReconciliationChoice] = useState<Record<string, boolean>>(readReconciliationView)
  const hasFilter = !!accountFilter || !!fromDate || !!toDate || catFilter.length > 0
  const [filterSheet, setFilterSheet] = useState<'account' | 'date' | 'cat' | null>(null)

  useEffect(() => {
    if (pendingCatTokens.length > 0) {
      setCatFilter(pendingCatTokens)
      clearPendingCats()
    }
    if (pendingAccount) {
      setAccountFilter(pendingAccount)
      clearPendingCats()
    }
  }, [])
  const [dataSheet, setDataSheet] = useState(false)

  const dateLabel = (() => {
    const f = fromDate ? fromDate.slice(5).replace('-', '/') : ''
    const t = toDate ? toDate.slice(5).replace('-', '/') : ''
    if (f && t) return fromDate === toDate ? f : `${f}–${t}`
    if (f) return `${f} 起`
    if (t) return `至 ${t}`
    return ''
  })()

  const dateFiltered = filterRecords(records, { from: fromDate, to: toDate })
  const filtered = dateFiltered.filter((e) => recordMatches(e, accountFilter, catFilter))

  const now = new Date()
  const remembered = accountFilter !== '' && reconciliationChoice[accountFilter] === true
  const showReconciliationControl = accountFilter !== '' && catFilter.length === 0
  const days = feedDays(storedRecords, accountFilter, catFilter, settings.anchors, { from: fromDate, to: toDate }, now, remembered)
  const notice = gapNotice(days)
  const jumpToGap = () => {
    const dayKey = latestGapDay(days)
    if (dayKey) scrollReconciliationGapIntoView(dayKey)
  }

  const routineCategories = [
    ...new Set([
      ...Object.values(settings.dayPlans).flat().map((b) => b.name),
      ...records.flatMap((e) => (e.kind === 'routine' ? [e.category] : [])),
    ]),
  ]
  const budgetNames = [
    ...new Set([...settings.budgets.map((b) => b.name), ...records.flatMap((e) => (e.kind === 'budget' ? [e.budget] : []))]),
  ]

  const scoped = dateFiltered.filter((e) => recordMatches(e, accountFilter, []))
  const catCounts = {
    routine: scoped.filter((e) => e.kind === 'routine').length,
    budget: scoped.filter((e) => e.kind === 'budget').length,
    fixed: scoped.filter((e) => e.kind === 'fixed').length,
    transfer: scoped.filter((e) => e.kind === 'transfer').length,
    income: scoped.filter((e) => e.kind === 'income').length,
    routineCat: Object.fromEntries(routineCategories.map((c) => [c, scoped.filter((e) => e.kind === 'routine' && e.category === c).length])),
    budgetCat: Object.fromEntries(budgetNames.map((b) => [b, scoped.filter((e) => e.kind === 'budget' && e.budget === b).length])),
  }

  return (
    <>
      <div className="page-head">
        <div className="records-head">
          <h1>流水</h1>
          {showReconciliationControl ? (
            <button
              type="button"
              className={`btn2 nowrap ${remembered ? 'on' : ''}`}
              aria-pressed={remembered}
              onClick={() => {
                const next = !remembered
                setReconciliationChoice((current) => ({ ...current, [accountFilter]: next }))
                writeReconciliationView(accountFilter, next)
              }}
            >
              启用对账视图
            </button>
          ) : null}
        </div>
        <div className="sub">
          {hasFilter ? `筛选中 · ${filtered.length}/${records.length} 笔` : `本机记录的全部流水 · ${records.length} 笔`}
          {' · '}
          <button type="button" className="link" onClick={() => setAdding(true)}>
            ＋ 记一笔
          </button>
        </div>
        <div className="chips">
          <button type="button" className={`btn2 ${accountFilter ? 'on' : ''}`} onClick={() => setFilterSheet('account')}>
            {accountFilter ? `账户 · ${accountFilter}` : '按账户筛选'}
          </button>
          <button type="button" className={`btn2 ${dateLabel ? 'on' : ''}`} onClick={() => setFilterSheet('date')}>
            {dateLabel ? `日期 · ${dateLabel}` : '按日期筛选'}
          </button>
          <button type="button" className={`btn2 ${catFilter.length ? 'on' : ''}`} onClick={() => setFilterSheet('cat')}>
            {catFilter.length ? `分类 · ${catFilter.length} 项` : '按分类筛选'}
          </button>
          <button type="button" className="btn2 push-end" onClick={() => setDataSheet(true)}>
            数据管理
          </button>
        </div>
      </div>
      {notice !== null && (
        <div className="card gap-notice">
          有对账差额。<button type="button" className="link" onClick={jumpToGap}>立即跳转</button>。
        </div>
      )}
      {days.length > 0 ? (
        days.map((day) => (
          <div className="card" key={`${accountFilter}:${day.dayKey}`}>
            <DayHeading dayKey={day.dayKey} outflow={day.outflow} income={day.income} now={now} />
            <RecordLines records={day.records} onEdit={setEditingId} />
            {day.reconciled && <ReconciliationFooter account={accountFilter} day={day} />}
          </div>
        ))
      ) : (
        <div className="card">
          <div className="small muted center">
            {records.length === 0 ? '还没有记录' : '没有符合条件的记录——试试清除筛选。'}
          </div>
        </div>
      )}
      {dataSheet && <DataSheet onClose={() => setDataSheet(false)} />}
      {filterSheet === 'account' && (
        <Sheet title="按账户筛选" onClose={() => setFilterSheet(null)}>
          <div className="picker-list">
            <button
              type="button"
              className={accountFilter === '' ? 'on' : ''}
              onClick={() => {
                setAccountFilter('')
                setFilterSheet(null)
              }}
            >
              全部账户
            </button>
            {settings.accounts.map((a) => (
              <button
                type="button"
                key={a}
                className={accountFilter === a ? 'on' : ''}
                onClick={() => {
                  setAccountFilter(a)
                  setFilterSheet(null)
                }}
              >
                {a}
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {filterSheet === 'date' && (
        <DateFilterSheet
          fromDate={fromDate}
          toDate={toDate}
          onApply={(f, t) => {
            setFromDate(f)
            setToDate(t)
            setFilterSheet(null)
          }}
          onClose={() => setFilterSheet(null)}
        />
      )}
      {filterSheet === 'cat' && (
        <CategoryFilterSheet
          selected={catFilter}
          routineCategories={routineCategories}
          budgetNames={budgetNames}
          counts={catCounts}
          onApply={(tokens) => {
            setCatFilter(tokens)
            setFilterSheet(null)
          }}
          onClose={() => setFilterSheet(null)}
        />
      )}
      {adding && <EntrySheet target={{ type: 'free' }} onClose={() => setAdding(false)} />}
      {editingId &&
        (() => {
          const ev = records.find((x) => x.id === editingId)
          if (!ev) return null
          if (ev.kind === 'fixed') {
            return <FixedExpenseSheet target={{ kind: 'edit', event: ev }} onClose={() => setEditingId(null)} />
          }
          const target = targetOf(ev)
          return target ? <EntrySheet target={target} existing={ev} onClose={() => setEditingId(null)} /> : null
        })()}
    </>
  )
}
