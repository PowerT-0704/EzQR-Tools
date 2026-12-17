import type { ScanTarget, StatusKind } from '../../shared/types'

export type MiniTarget = Extract<ScanTarget, { kind: 'mini' }>

export interface UiStatus {
  kind: StatusKind
  message: string
}

