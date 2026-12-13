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

const dbFiles = tsFiles(join(src, 'db')).map((f) => relative(src, f))

const offenders = dbFiles.filter((f) =>
  /from\s+['"]\.\.\/sync\/records['"]/.test(readFileSync(join(src, f), 'utf8')),
)

test('the scan finds data-layer files to check', () => {
  expect(dbFiles.length).toBeGreaterThan(0)
})

test('the data layer does not import from sync/records', () => {
  expect(
    offenders,
    `These files import from ../sync/records; the data layer sits below sync: ${offenders.join(', ')}`,
  ).toEqual([])
})
