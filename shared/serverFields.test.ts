import { describe, expect, it } from 'vitest'
import { fieldPath, PHOTO_HOLDERS } from './serverFields.ts'

describe('serverFields', () => {
  it('builds a JSON path for a field the server reads', () => {
    expect(fieldPath('entry', 'photoId')).toBe('$.photoId')
    expect(fieldPath('photo', 'lastComboId')).toBe('$.lastComboId')
  })

  it('rejects a field the server does not read', () => {
    // @ts-expect-error a field the server doesn't read
    expect(fieldPath('entry', 'note')).toBe('$.note')
  })

  it('lists the records that can hold a photo', () => {
    expect(PHOTO_HOLDERS).toEqual([
      { kind: 'entry', field: 'photoId' },
      { kind: 'glaze', field: 'swatchPhotoId' },
      { kind: 'combo', field: 'swatchPhotoId' },
    ])
  })
})
