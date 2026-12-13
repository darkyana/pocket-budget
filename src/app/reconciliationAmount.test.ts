import { describe, expect, it } from 'vitest'
import { keepSignedDecimal, toggleAmountSign } from './reconciliationAmount'

describe('对账金额草稿', () => {
  it('保留数字、一个小数点和开头的负号', () => {
    expect(keepSignedDecimal('120.5')).toBe('120.5')
    expect(keepSignedDecimal('-80.25')).toBe('-80.25')
    expect(keepSignedDecimal('-')).toBe('-')
    expect(keepSignedDecimal('-.5')).toBe('-.5')
    expect(keepSignedDecimal('12.3.4')).toBe('12.34')
    expect(keepSignedDecimal('ab-12元')).toBe('-12')
  })

  it('键盘把负号打在末尾时，仍收成开头的负号', () => {
    expect(keepSignedDecimal('80-')).toBe('-80')
    expect(keepSignedDecimal('80.5-')).toBe('-80.5')
  })

  it('负号键在正负之间切换，空金额先记成负号', () => {
    expect(toggleAmountSign('')).toBe('-')
    expect(toggleAmountSign('-')).toBe('')
    expect(toggleAmountSign('120.50')).toBe('-120.50')
    expect(toggleAmountSign('-120.50')).toBe('120.50')
  })
})
