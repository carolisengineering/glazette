import 'fake-indexeddb/auto'
import { unzipSync } from 'fflate'
import { beforeEach, expect, test } from 'vitest'
import { comboId } from '../db/combos'
import { db } from '../db/db'
import { lenientBytes } from '../test/bytes'
import {
  clayRow,
  comboRow,
  entryRow,
  glazeRow,
  layerRow,
  photoRow,
  pieceRow,
  settingsRow,
} from '../test/rows'
import {
  backupFileName,
  exportZip as exportStrict,
  readBlobBytes,
} from './export'
import type { BackupJson } from './format'

const exportZip = (now?: Date) => exportStrict(now, lenientBytes)

async function unpack(blob: Blob) {
  const files = unzipSync(await lenientBytes(blob))
  const json = JSON.parse(
    new TextDecoder().decode(files['glazette.json']),
  ) as BackupJson
  return { files, json }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

test('export holds every table, tombstones included, and photos by hash', async () => {
  await db.pieces.bulkAdd([
    { id: 'p1', createdAt: 'a', updatedAt: 'a' },
    { id: 'p2', createdAt: 'a', updatedAt: 'a', deletedAt: 'z' },
  ])
  await db.entries.add({
    id: 'e1',
    pieceId: 'p1',
    stage: 'thrown',
    photoId: 'ph1',
    date: '2026-11-01',
    deletedAt: 'z',
  })
  await db.glazeApps.add({
    id: 'g1',
    entryId: 'e1',
    pieceId: 'p1',
    glazeId: 'gl1',
    order: 0,
  })
  await db.glazes.add({
    id: 'gl1',
    name: 'Celadon',
    color: '#abc',
    deletedAt: 'z',
  })
  await db.clays.add({ id: 'c1', name: 'Buff' })
  await db.photos.bulkAdd([
    {
      id: 'ph1',
      blob: new Blob(['full1'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb1'], { type: 'image/jpeg' }),
      hash: 'h1',
      width: 10,
      height: 20,
      takenAt: 't',
    },
    {
      id: 'ph2',
      blob: new Blob(['full2'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb2'], { type: 'image/jpeg' }),
      hash: 'h2',
      width: 1,
      height: 2,
      takenAt: 't',
      deletedAt: 'z',
    },
  ])

  const out = await exportZip(new Date('2026-11-05T12:00:00Z'))
  expect(out.type).toBe('application/zip')
  const { files, json } = await unpack(out)
  expect(json.version).toBe(1)
  expect(json.dbVersion).toBe(db.verno)
  expect(json.exportedAt).toBe('2026-11-05T12:00:00.000Z')
  expect(json.pieces.map((p) => p.id).sort()).toEqual(['p1', 'p2'])
  expect(json.entries[0].deletedAt).toBe('z')
  expect(json.glazeApps).toHaveLength(1)
  expect(json.glazes[0].deletedAt).toBe('z')
  expect(json.clays).toHaveLength(1)
  expect(json.photos.map((p) => p.hash).sort()).toEqual(['h1', 'h2'])
  expect(json.photos[0]).not.toHaveProperty('blob')
  expect(json.photos[0]).not.toHaveProperty('thumb')
  expect(json.photos.find((p) => p.id === 'ph2')?.deletedAt).toBe('z')
  expect(Object.keys(files).sort()).toEqual([
    'glazette.json',
    'photos/h1.jpg',
    'photos/h2.jpg',
    'thumbs/h1.jpg',
    'thumbs/h2.jpg',
  ])
  // Contents aren't checked: fake-indexeddb drops stored Blob bytes.
})

test("a backup saves while some photos haven't downloaded", async () => {
  await db.photos.bulkAdd([
    {
      id: 'ph1',
      blob: new Blob(['full'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb'], { type: 'image/jpeg' }),
      hash: 'h1',
      width: 1,
      height: 1,
      takenAt: 't',
    },
    {
      id: 'ph2',
      hash: 'h2',
      width: 1,
      height: 1,
      takenAt: 't',
      needsDownload: 1,
    },
  ])

  const { files, json } = await unpack(await exportZip())

  expect(json.photos.map((p) => p.hash).sort()).toEqual(['h1', 'h2'])
  expect(Object.keys(files).sort()).toEqual([
    'glazette.json',
    'photos/h1.jpg',
    'thumbs/h1.jpg',
  ])
  for (const meta of json.photos) {
    expect(meta).not.toHaveProperty('dirty')
    expect(meta).not.toHaveProperty('needsUpload')
    expect(meta).not.toHaveProperty('needsDownload')
  }
})

test('a backup holds bytes from the table, and from a row not moved yet', async () => {
  await db.photoBytes.add({
    hash: 'h1',
    blob: new Blob(['full1'], { type: 'image/jpeg' }),
    thumb: new Blob(['thumb1'], { type: 'image/jpeg' }),
  })
  await db.photos.bulkAdd([
    { id: 'moved', hash: 'h1', width: 1, height: 1, takenAt: 't' },
    {
      id: 'old',
      blob: new Blob(['full2'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb2'], { type: 'image/jpeg' }),
      hash: 'h2',
      width: 1,
      height: 1,
      takenAt: 't',
    },
  ])

  const { files, json } = await unpack(await exportZip())

  expect(Object.keys(files).sort()).toEqual([
    'glazette.json',
    'photos/h1.jpg',
    'photos/h2.jpg',
    'thumbs/h1.jpg',
    'thumbs/h2.jpg',
  ])
  expect(json.photos.map((p) => p.id).sort()).toEqual(['moved', 'old'])
  for (const meta of json.photos) {
    expect(meta).not.toHaveProperty('blob')
    expect(meta).not.toHaveProperty('thumb')
  }
  // Contents aren't checked: fake-indexeddb drops stored Blob bytes.
})

test('rows sharing a hash export its files once', async () => {
  await db.photoBytes.add({
    hash: 'h1',
    blob: new Blob(['full'], { type: 'image/jpeg' }),
    thumb: new Blob(['thumb'], { type: 'image/jpeg' }),
  })
  await db.photos.bulkAdd([
    { id: 'kept', hash: 'h1', width: 1, height: 1, takenAt: 't' },
    {
      id: 'gone',
      hash: 'h1',
      width: 1,
      height: 1,
      takenAt: 't',
      deletedAt: 'z',
      mergedInto: 'kept',
    },
  ])
  let reads = 0
  const counted = (blob: Blob) => {
    reads++
    return lenientBytes(blob)
  }
  const { json } = await unpack(await exportStrict(new Date(), counted))
  expect(json.photos).toHaveLength(2)
  expect(reads).toBe(2)
})

test("a backup includes a swatch photo's image and the glaze's link", async () => {
  await db.photoBytes.add({
    hash: 'h1',
    blob: new Blob(['full'], { type: 'image/jpeg' }),
    thumb: new Blob(['thumb'], { type: 'image/jpeg' }),
  })
  await db.photos.add({
    id: 'sw1',
    hash: 'h1',
    width: 600,
    height: 600,
    takenAt: 't',
    swatch: 1,
  })
  await db.glazes.add({
    id: 'gl1',
    name: 'Celadon',
    color: '#9dbbaa',
    swatchPhotoId: 'sw1',
  })

  const { files, json } = await unpack(await exportZip())

  expect(json.glazes[0].swatchPhotoId).toBe('sw1')
  expect(json.photos).toEqual([
    expect.objectContaining({ id: 'sw1', swatch: 1 }),
  ])
  expect(Object.keys(files).sort()).toEqual([
    'glazette.json',
    'photos/h1.jpg',
    'thumbs/h1.jpg',
  ])
})

test('an undated step exports with no date key', async () => {
  await db.entries.add({ id: 'e1', pieceId: 'p1', stage: 'bisqued' })
  const { json } = await unpack(await exportZip())
  expect(json.entries[0]).not.toHaveProperty('date')
})

test('settings export includes the studio name', async () => {
  await db.settings.add({
    id: 'app',
    defaultCone: '6',
    bisqueNote: 'b',
    firedNote: 'f',
    studioName: 'Penguin Foot',
  })
  const { json } = await unpack(await exportZip())
  expect(json.settings?.studioName).toBe('Penguin Foot')
})

test('backupFileName uses the local day', () => {
  expect(backupFileName(new Date(2026, 10, 5, 23, 30))).toBe(
    'glazette-2026-11-05.zip',
  )
})

test('the default reader rejects a non-Blob instead of exporting nothing', async () => {
  await expect(readBlobBytes({} as Blob)).rejects.toThrow(/not a Blob/)
  await db.photos.add({
    id: 'ph1',
    blob: new Blob(['x'], { type: 'image/jpeg' }),
    thumb: new Blob(['t'], { type: 'image/jpeg' }),
    hash: 'h1',
    width: 1,
    height: 1,
    takenAt: 't',
  })
  // fake-indexeddb hands back plain objects, so the strict default must fail.
  await expect(exportStrict()).rejects.toThrow(/not a Blob/)
})

test('a backup holds combos and their swatch photos', async () => {
  await db.photoBytes.add({
    hash: 'h1',
    blob: new Blob(['full'], { type: 'image/jpeg' }),
    thumb: new Blob(['thumb'], { type: 'image/jpeg' }),
  })
  await db.photos.add({
    id: 'sw1',
    hash: 'h1',
    width: 600,
    height: 600,
    takenAt: 't',
    swatch: 1,
  })
  await db.combos.add({
    id: comboId(['gl1', 'gl2']),
    layers: ['gl1', 'gl2'],
    swatchPhotoId: 'sw1',
  })

  const { files, json } = await unpack(await exportZip())

  expect(json.combos).toEqual([
    expect.objectContaining({
      id: comboId(['gl1', 'gl2']),
      layers: ['gl1', 'gl2'],
      swatchPhotoId: 'sw1',
    }),
  ])
  expect(Object.keys(files)).toContain('photos/h1.jpg')
})

test('the backup file keeps its keys and their order', async () => {
  await db.pieces.add(pieceRow('p1'))
  await db.entries.add(entryRow('e1', 'p1', 'thrown'))
  await db.glazeApps.add(layerRow('a1', 'e1', 'p1', 'g1'))
  await db.glazes.add(glazeRow('g1', 'Celadon'))
  await db.combos.add(comboRow(['g1', 'g2'], 'ph1'))
  await db.clays.add(clayRow('c1', 'Buff'))
  await db.settings.add(settingsRow())
  await db.photos.add({
    ...photoRow('ph1', 'h1'),
    blob: new Blob(['full'], { type: 'image/jpeg' }),
    thumb: new Blob(['thumb'], { type: 'image/jpeg' }),
    dirty: 1,
  })

  const { json } = await unpack(await exportZip())

  expect(Object.keys(json)).toEqual([
    'version',
    'dbVersion',
    'exportedAt',
    'pieces',
    'entries',
    'glazeApps',
    'glazes',
    'combos',
    'clays',
    'settings',
    'photos',
  ])
  expect(Array.isArray(json.settings)).toBe(false) // one row, not a list
  expect(json.settings?.id).toBe('app')
  expect(json.photos[0]).not.toHaveProperty('dirty') // no device-only fields
})

test('an empty database exports settings as null', async () => {
  const { json } = await unpack(await exportZip())
  expect(json.settings).toBeNull()
})
