export function keepSignedDecimal(raw: string): string {
  const cleaned = raw.replace(/[^\d.-]/g, '')
  const negative = cleaned.startsWith('-') || (cleaned.endsWith('-') && cleaned !== '-')
  let body = cleaned.replace(/-/g, '')
  const dot = body.indexOf('.')
  if (dot !== -1) body = `${body.slice(0, dot + 1)}${body.slice(dot + 1).replace(/\./g, '')}`
  return `${negative ? '-' : ''}${body}`
}

export function toggleAmountSign(draft: string): string {
  return draft.startsWith('-') ? draft.slice(1) : `-${draft}`
}
