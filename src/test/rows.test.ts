import { comboId } from '../db/combos'
import {
  isClayRow,
  isEntryRow,
  isGlazeRow,
  isLayerRow,
  isPhotoRow,
  isPieceRow,
  isSettingsRow,
} from '../db/rowChecks'
import { DEFAULT_GLAZE_COLOR } from '../db/seed'
import {
  clayRow,
  comboRow,
  entryRow,
  glazeRow,
  layerRow,
  photoRow,
  pieceRow,
  settingsRow,
  T1,
  T2,
} from './rows'

test('each builder returns exactly its required fields', () => {
  expect(pieceRow('p')).toEqual({ id: 'p', createdAt: T1, updatedAt: T1 })
  expect(entryRow('e', 'p', 'glazed')).toEqual({
    id: 'e',
    pieceId: 'p',
    stage: 'glazed',
  })
  expect(layerRow('a', 'e', 'p', 'g')).toEqual({
    id: 'a',
    entryId: 'e',
    pieceId: 'p',
    glazeId: 'g',
    order: 0,
  })
  expect(glazeRow('g', 'Celadon')).toEqual({
    id: 'g',
    name: 'Celadon',
    color: DEFAULT_GLAZE_COLOR,
  })
  expect(comboRow(['g1', 'g2'], 'ph')).toEqual({
    id: comboId(['g1', 'g2']),
    layers: ['g1', 'g2'],
    swatchPhotoId: 'ph',
  })
  expect(clayRow('c', 'Porcelain')).toEqual({ id: 'c', name: 'Porcelain' })
  expect(photoRow('ph', 'h')).toEqual({
    id: 'ph',
    hash: 'h',
    width: 1,
    height: 1,
    takenAt: T1,
  })
})

test('the settings builder returns the app row with its defaults', () => {
  expect(settingsRow()).toEqual({
    id: 'app',
    defaultCone: '6',
    bisqueNote: '',
    firedNote: '',
    updatedAt: T1,
  })
  expect(settingsRow({ defaultCone: '10' }).defaultCone).toBe('10')
})

test('extra overrides a default and adds fields', () => {
  expect(pieceRow('p', { updatedAt: T2, name: 'Mug' })).toEqual({
    id: 'p',
    createdAt: T1,
    updatedAt: T2,
    name: 'Mug',
  })
  expect(layerRow('a', 'e', 'p', 'g', { order: 2, dips: 3 }).order).toBe(2)
})

test('every row passes the row check sync applies', () => {
  expect(isPieceRow(pieceRow('p'))).toBe(true)
  expect(isEntryRow(entryRow('e', 'p', 'thrown'))).toBe(true)
  expect(isLayerRow(layerRow('a', 'e', 'p', 'g'))).toBe(true)
  expect(isGlazeRow(glazeRow('g', 'Celadon'))).toBe(true)
  expect(isClayRow(clayRow('c', 'Porcelain'))).toBe(true)
  expect(isPhotoRow(photoRow('ph', 'a'.repeat(64)))).toBe(true)
  expect(isSettingsRow(settingsRow())).toBe(true)
})
