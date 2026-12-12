import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, test } from 'vitest'

const src = join(__dirname, '..')

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return tsxFiles(path)
    return e.name.endsWith('.tsx') ? [path] : []
  })
}

const offenders = tsxFiles(src)
  .map((f) => relative(src, f))
  .filter((f) => !f.startsWith('db/') && !/\.test\.tsx$/.test(f))
  .filter((f) => readFileSync(join(src, f), 'utf8').includes('db.transaction('))

test('no screen opens a database transaction: saves go through src/db', () => {
  expect(offenders, `Move these transactions into src/db/saves.ts`).toEqual([])
})
