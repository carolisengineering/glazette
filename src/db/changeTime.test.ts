import { expect, test } from 'vitest'
import { changedAt, changeTime, justAfter } from './changeTime'

const EPOCH_TIME = '1970-01-01T00:00:00.000Z'

test('changedAt is updatedAt for a live row', () => {
  expect(changedAt({ updatedAt: '2026-01-01T00:00:00.000Z' })).toBe(
    '2026-01-01T00:00:00.000Z',
  )
})
test('changedAt is the later of updatedAt and deletedAt', () => {
  expect(
    changedAt({
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: '2026-02-01T00:00:00.000Z',
    }),
  ).toBe('2026-02-01T00:00:00.000Z')
  expect(
    changedAt({
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: '2026-02-01T00:00:00.000Z',
    }),
  ).toBe('2026-03-01T00:00:00.000Z')
})
test('changedAt of a row with no dates is 1970', () => {
  expect(changedAt({})).toBe(EPOCH_TIME)
})
test('changedAt reads a date that is not in the exact form, and treats junk as 1970', () => {
  expect(changedAt({ updatedAt: '2026-01-01T00:00:00Z' })).toBe(
    '2026-01-01T00:00:00.000Z',
  )
  expect(changedAt({ updatedAt: 'not a date' })).toBe(EPOCH_TIME)
  expect(changedAt({ updatedAt: 5 as unknown as string })).toBe(EPOCH_TIME)
})
test('justAfter is one millisecond later', () => {
  expect(justAfter('2026-01-01T00:00:00.000Z')).toBe('2026-01-01T00:00:00.001Z')
  expect(justAfter('2026-01-01T23:59:59.999Z')).toBe('2026-01-02T00:00:00.000Z')
})
test('changeTime is now when the row last changed before now', () => {
  expect(
    changeTime(
      { updatedAt: '2026-01-01T00:00:00.000Z' },
      '2026-06-01T00:00:00.000Z',
    ),
  ).toBe('2026-06-01T00:00:00.000Z')
})
test('changeTime is just after the row when the row is dated ahead of now', () => {
  expect(
    changeTime(
      { updatedAt: '2026-09-01T00:00:00.000Z' },
      '2026-06-01T00:00:00.000Z',
    ),
  ).toBe('2026-09-01T00:00:00.001Z')
  expect(
    changeTime(
      {
        updatedAt: '2026-01-01T00:00:00.000Z',
        deletedAt: '2026-09-01T00:00:00.000Z',
      },
      '2026-06-01T00:00:00.000Z',
    ),
  ).toBe('2026-09-01T00:00:00.001Z')
})
test('changeTime of a row dated exactly now is just after it', () => {
  expect(
    changeTime(
      { updatedAt: '2026-06-01T00:00:00.000Z' },
      '2026-06-01T00:00:00.000Z',
    ),
  ).toBe('2026-06-01T00:00:00.001Z')
})
