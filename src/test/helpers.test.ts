import { db } from '../db/db'
import { setSinkForTests, track } from '../telemetry/telemetry'
import { resetAppDb, stubObjectUrls } from './appDb'
import { eventsNamed, recordEvents } from './events'
import { processedPhoto } from './photos'
import { pieceRow } from './rows'

afterEach(() => setSinkForTests(undefined))

test('processedPhoto with no tag is the capture tests photo', () => {
  const p = processedPhoto()
  expect(p).toMatchObject({
    hash: 'hash-1',
    width: 800,
    height: 600,
    takenAt: '2026-10-30T09:00:00.000Z',
  })
  expect(p.blob.type).toBe('image/jpeg')
  expect(p.blob.size).toBe(4) // 'full'
})

test('processedPhoto with a tag derives its hash, and extra overrides', () => {
  expect(processedPhoto('fired').hash).toBe('hash-fired')
  expect(processedPhoto('x', { width: 10 }).width).toBe(10)
})

test('processedPhoto never shares a Blob between calls', () => {
  expect(processedPhoto().blob).not.toBe(processedPhoto().blob)
  expect(processedPhoto('a').thumb).not.toBe(processedPhoto('a').thumb)
})

test('resetAppDb empties the database and seeds defaults', async () => {
  await resetAppDb()
  await db.pieces.add(pieceRow('p'))
  await resetAppDb()
  expect(await db.pieces.count()).toBe(0)
  expect(await db.settings.get('app')).toBeDefined()
  expect(URL.createObjectURL(new Blob(['x']))).toMatch(/^blob:/)
})

test('resetAppDb can skip the defaults', async () => {
  await resetAppDb({ defaults: false })
  expect(await db.settings.count()).toBe(0)
})

test('stubObjectUrls takes a custom url', () => {
  stubObjectUrls(() => 'blob:preview')
  expect(URL.createObjectURL(new Blob(['x']))).toBe('blob:preview')
})

test('recordEvents collects tracked events by name', () => {
  const events = recordEvents()
  track('piece_deleted', {})
  track('put_back', { kind: 'piece' })
  expect(events.map(([n]) => n)).toEqual(['piece_deleted', 'put_back'])
  expect(eventsNamed(events, 'put_back')).toEqual([
    ['put_back', { kind: 'piece' }],
  ])
})
