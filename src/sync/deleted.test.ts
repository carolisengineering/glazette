import type { Combo, Glaze, Photo, Piece } from '../db/types'
import { photoRow } from '../test/rows'
import { daysLeftLabel, deletedRows } from './deleted'

const HEARD = '2026-01-01T00:00:00.000Z'
const after = (ms: number) => new Date(Date.parse(HEARD) + ms)
const HOUR = 3_600_000
const DAY = 24 * HOUR

test('days left counts from when the server heard, rounded up', () => {
  expect(daysLeftLabel(HEARD, after(0))).toBe('30 days left')
  expect(daysLeftLabel(HEARD, after(DAY))).toBe('29 days left')
  expect(daysLeftLabel(HEARD, after(27 * DAY + 12 * HOUR))).toBe('3 days left')
  expect(daysLeftLabel(HEARD, after(29 * DAY))).toBe('1 day left')
  expect(daysLeftLabel(HEARD, after(29 * DAY + 23 * HOUR))).toBe('1 day left')
  expect(daysLeftLabel(HEARD, after(30 * DAY))).toBe('Less than a day left')
  expect(daysLeftLabel(HEARD, after(31 * DAY))).toBe('Less than a day left')
})

const T = '2026-01-02T00:00:00.000Z'
const piece = (id: string, extra: Partial<Piece> = {}): Piece => ({
  id,
  createdAt: T,
  updatedAt: T,
  ...extra,
})
const photo = (id: string, extra: Partial<Photo> = {}): Photo =>
  photoRow(id, 'a'.repeat(64), { takenAt: T, ...extra })
const map = <V extends { id: string }>(rows: V[]) =>
  new Map(rows.map((r) => [r.id, r]))

test('only rows still deleted here are listed', () => {
  const pieces = map([
    piece('gone', { deletedAt: T }),
    piece('live'),
    piece('stub', { deletedAt: T, purgedAt: T }),
  ])
  const photos = map([
    photo('p-gone', { deletedAt: T }),
    photo('p-live'),
    photo('p-stub', { deletedAt: T, purgedAt: T }),
    photo('p-merged', { deletedAt: T, mergedInto: 'p-gone' }),
  ])
  const item = (kind: 'piece' | 'photo', id: string) => ({
    kind,
    id,
    heardAt: HEARD,
  })
  const rows = deletedRows(
    [
      item('piece', 'gone'),
      item('piece', 'live'),
      item('piece', 'stub'),
      item('piece', 'unknown'),
      item('photo', 'p-gone'),
      item('photo', 'p-live'),
      item('photo', 'p-stub'),
      item('photo', 'p-merged'),
      item('photo', 'p-unknown'),
    ],
    pieces,
    photos,
    new Map(),
    new Map(),
  )
  expect(
    rows.map((r) => (r.kind === 'piece' ? r.piece.id : r.photo.id)),
  ).toEqual(['gone', 'p-gone'])
})

test('a photo row carries its piece', () => {
  const pieces = map([piece('p1')])
  const photos = map([
    photo('known', { deletedAt: T, lastPieceId: 'p1' }),
    photo('unknown', { deletedAt: T, lastPieceId: 'nope' }),
  ])
  const rows = deletedRows(
    [
      { kind: 'photo', id: 'known', heardAt: HEARD },
      { kind: 'photo', id: 'unknown', heardAt: HEARD },
    ],
    pieces,
    photos,
    new Map(),
    new Map(),
  )
  expect(rows[0]).toMatchObject({ kind: 'photo', piece: { id: 'p1' } })
  expect(rows[1]).toMatchObject({ kind: 'photo' })
  expect(
    rows[1] && 'piece' in rows[1] ? rows[1].piece : undefined,
  ).toBeUndefined()
})

test("a photo whose piece was purged doesn't name it", () => {
  const pieces = map([
    piece('stub', { name: 'Blue mug', deletedAt: T, purgedAt: T }),
  ])
  const photos = map([photo('ph', { deletedAt: T, lastPieceId: 'stub' })])
  const [row] = deletedRows(
    [{ kind: 'photo', id: 'ph', heardAt: HEARD }],
    pieces,
    photos,
    new Map(),
    new Map(),
  )
  expect(row).toMatchObject({ kind: 'photo', photo: { id: 'ph' } })
  expect(row && 'piece' in row ? row.piece : undefined).toBeUndefined()
})

test('a deleted swatch photo is not listed', () => {
  const photos = map([photo('sw', { deletedAt: T, swatch: 1 })])
  expect(
    deletedRows(
      [{ kind: 'photo', id: 'sw', heardAt: HEARD }],
      new Map(),
      photos,
      new Map(),
      new Map(),
    ),
  ).toEqual([])
})

const glaze = (id: string, name: string): Glaze => ({ id, name, color: '#888' })
const combo = (id: string, layers: string[]): Combo => ({
  id,
  layers,
  swatchPhotoId: 'x',
})
const lost = (id: string) => [{ kind: 'photo' as const, id, heardAt: HEARD }]

test("a swatch lost to sync is listed with its glaze's current name", () => {
  const photos = map([
    photo('sw', { deletedAt: T, swatch: 1, lastGlazeId: 'g1' }),
  ])
  const [row] = deletedRows(
    lost('sw'),
    new Map(),
    photos,
    map([glaze('g1', 'Tenmoku')]),
    new Map(),
  )
  expect(row).toMatchObject({
    kind: 'photo',
    swatch: { kind: 'glaze', name: 'Tenmoku' },
  })
})

test('a combo photo lost to sync is listed with its layers top first', () => {
  const photos = map([
    photo('sw', { deletedAt: T, swatch: 1, lastComboId: 'c1' }),
  ])
  const [row] = deletedRows(
    lost('sw'),
    new Map(),
    photos,
    map([glaze('a', 'A'), glaze('b', 'B'), glaze('c', 'C')]),
    map([combo('c1', ['a', 'b', 'c'])]),
  )
  expect(row).toMatchObject({
    swatch: { kind: 'combo', name: 'A over B over C' },
  })
})

test("a lost swatch whose glaze isn't here yet is listed without a name", () => {
  const photos = map([
    photo('g', { deletedAt: T, swatch: 1, lastGlazeId: 'g1' }),
    photo('c', { deletedAt: T, swatch: 1, lastComboId: 'c1' }),
    photo('l', { deletedAt: T, swatch: 1, lastComboId: 'c2' }),
  ])
  const rows = deletedRows(
    [...lost('g'), ...lost('c'), ...lost('l')],
    new Map(),
    photos,
    map([glaze('a', 'A')]),
    map([combo('c2', ['a', 'missing'])]),
  )
  expect(rows.map((r) => r.kind === 'photo' && r.swatch)).toEqual([
    { kind: 'glaze' },
    { kind: 'combo' },
    { kind: 'combo' },
  ])
})
