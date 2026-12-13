const KEY = 'pocket-budget.reconciliation-view'

function localStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readReconciliationView(): Record<string, boolean> {
  const store = localStore()
  if (!store) return {}
  try {
    const raw = store.getItem(KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const choices: Record<string, boolean> = {}
    for (const [account, enabled] of Object.entries(parsed)) {
      if (typeof enabled === 'boolean') choices[account] = enabled
    }
    return choices
  } catch {
    return {}
  }
}

export function writeReconciliationView(account: string, enabled: boolean): void {
  const store = localStore()
  if (!store || !account) return
  const choices = readReconciliationView()
  choices[account] = enabled
  try {
    store.setItem(KEY, JSON.stringify(choices))
  } catch {
    return
  }
}
