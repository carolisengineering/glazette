import { PHOTO_HOLDERS } from '../shared/serverFields'
import { buildHolderSql, HOLDER_SQL } from './photoHolders'

test('every holder appears in all three fragments', () => {
  const sql = buildHolderSql([
    ...PHOTO_HOLDERS,
    { kind: 'glazeApp', field: 'coverPhotoId' },
  ])
  for (const fragment of [sql.exists, sql.shownBy, sql.held]) {
    expect(fragment).toContain('glazeApp')
    expect(fragment).toContain('$.coverPhotoId')
  }
})

test('the fragments read deletedAt and each holder field by path', () => {
  expect(HOLDER_SQL.exists).toContain('$.photoId')
  expect(HOLDER_SQL.exists).toContain('$.swatchPhotoId')
  expect(HOLDER_SQL.exists).toContain('$.deletedAt')
})
