import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RECORD_KINDS } from '../../shared/syncProtocol'
import { GlazetteDB } from './db'
import { KIND_SPECS, KIND_TABLES } from './kinds'

let db: GlazetteDB

beforeEach(async () => {
  db = new GlazetteDB(`kinds-${crypto.randomUUID()}`)
  await db.open()
})

afterEach(async () => {
  await db.delete()
})

test('every table except the two device-only ones has a kind, and every kind has a table', () => {
  const tables = db.tables
    .map((t) => t.name)
    .filter((n) => n !== 'photoBytes' && n !== 'syncState')
  expect([...KIND_TABLES].sort()).toEqual(tables.sort())
})

test('there is one spec per record kind and no two share a table or a backup key', () => {
  expect(Object.keys(KIND_SPECS).sort()).toEqual([...RECORD_KINDS].sort())
  const specs = Object.values(KIND_SPECS)
  expect(new Set(specs.map((s) => s.table)).size).toBe(specs.length)
  expect(new Set(specs.map((s) => s.backupKey)).size).toBe(specs.length)
})

test('the tables come in push order, photos last', () => {
  expect(KIND_TABLES).toEqual([
    'pieces',
    'entries',
    'glazeApps',
    'glazes',
    'combos',
    'clays',
    'settings',
    'photos',
  ])
  expect(KIND_TABLES[KIND_TABLES.length - 1]).toBe('photos')
})

test('the settings check accepts only the app row', () => {
  const validSettings = {
    id: 'app',
    defaultCone: '6',
    bisqueNote: '',
    firedNote: '',
  }
  expect(KIND_SPECS.settings.check(validSettings)).toBe(true)
  expect(KIND_SPECS.settings.check({ ...validSettings, id: 'other' })).toBe(
    false,
  )
})

// Read from this file's own directory: vitest also scans the worktrees, so the
// working directory is not always this checkout.
const importsOf = (file: string) =>
  [
    ...readFileSync(join(__dirname, file), 'utf8').matchAll(
      /(?:from|import)\s+['"]([^'"]+)['"]/g,
    ),
  ].map((m) => m[1])

test('kinds.ts imports only the row checks and shared code', () => {
  const sources = importsOf('kinds.ts')
  expect(sources.length).toBeGreaterThan(0)
  for (const s of sources) {
    expect(s === './rowChecks' || s.startsWith('../../shared/'), s).toBe(true)
  }
})

test('rowChecks.ts imports nothing from the database, sync or backup', () => {
  const sources = importsOf('rowChecks.ts')
  expect(sources.length).toBeGreaterThan(0)
  for (const s of sources) {
    expect(s, s).not.toMatch(/(^|\/)(db|sync|backup)(\/|$)|^\.\/db$/)
  }
})
