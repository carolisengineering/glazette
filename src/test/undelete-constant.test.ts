import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, test } from 'vitest'

const src = join(__dirname, '..')

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return tsFiles(path)
    return /\.tsx?$/.test(e.name) ? [path] : []
  })
}

// Built from two pieces so this file does not match itself.
const NAME = ['UNDELETE', 'PHOTO'].join('_')
const ALLOWED = ['db/photoRefs.ts', 'db/photoRefs.test.ts']

test('only photoRefs names the undelete constant, so every undelete is dated', () => {
  const offenders = tsFiles(src)
    .map((f) => relative(src, f))
    .filter((f) => !ALLOWED.includes(f))
    .filter((f) => readFileSync(join(src, f), 'utf8').includes(NAME))
  expect(offenders).toEqual([])
})
