import { comboId } from '../db/combos'
import { DEFAULT_GLAZE_COLOR } from '../db/seed'
import type {
  Clay,
  Combo,
  Glaze,
  GlazeApplication,
  Photo,
  Piece,
  Settings,
  Stage,
  StageEntry,
} from '../db/types'

export const T1 = '2026-01-01T00:00:00.000Z'
export const T2 = '2026-02-01T00:00:00.000Z'
export const T3 = '2026-03-01T00:00:00.000Z'

export const pieceRow = (id: string, extra?: Partial<Piece>): Piece => ({
  id,
  createdAt: T1,
  updatedAt: T1,
  ...extra,
})

export const entryRow = (
  id: string,
  pieceId: string,
  stage: Stage,
  extra?: Partial<StageEntry>,
): StageEntry => ({ id, pieceId, stage, ...extra })

export const layerRow = (
  id: string,
  entryId: string,
  pieceId: string,
  glazeId: string,
  extra?: Partial<GlazeApplication>,
): GlazeApplication => ({ id, entryId, pieceId, glazeId, order: 0, ...extra })

export const glazeRow = (
  id: string,
  name: string,
  extra?: Partial<Glaze>,
): Glaze => ({ id, name, color: DEFAULT_GLAZE_COLOR, ...extra })

export const comboRow = (
  layers: string[],
  swatchPhotoId: string,
  extra?: Partial<Combo>,
): Combo => ({ id: comboId(layers), layers, swatchPhotoId, ...extra })

export const clayRow = (
  id: string,
  name: string,
  extra?: Partial<Clay>,
): Clay => ({
  id,
  name,
  ...extra,
})

export const photoRow = (
  id: string,
  hash: string,
  extra?: Partial<Photo>,
): Photo => ({
  id,
  hash,
  width: 1,
  height: 1,
  takenAt: T1,
  ...extra,
})

export const settingsRow = (extra?: Partial<Settings>): Settings => ({
  id: 'app',
  defaultCone: '6',
  bisqueNote: '',
  firedNote: '',
  updatedAt: T1,
  ...extra,
})
