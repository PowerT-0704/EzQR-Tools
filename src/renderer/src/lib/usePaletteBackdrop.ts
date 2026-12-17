import { useEffect, useState } from 'react'
import type { PaletteName } from '../../../shared/types'
import { PALETTE_DEFINITIONS } from './appearance'
import { watchBackdropSize } from './watchBackdropSize'

function drawBackdrop(canvas: HTMLCanvasElement, palette: PaletteName): void {
  const width = Math.max(720, window.innerWidth)
  const height = Math.max(520, window.innerHeight)
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return

  const { swatches } = PALETTE_DEFINITIONS[palette]
  const base = context.createLinearGradient(0, 0, width, height)
  base.addColorStop(0, swatches[0])
  base.addColorStop(0.52, swatches[1])
  base.addColorStop(1, swatches[2])
  context.fillStyle = base
  context.fillRect(0, 0, width, height)

  const glowA = context.createRadialGradient(
    width * 0.18,
    height * 0.12,
    0,
    width * 0.18,
    height * 0.12,
    width * 0.55
  )
  glowA.addColorStop(0, 'rgb(255 255 255 / 78%)')
  glowA.addColorStop(0.48, 'rgb(255 255 255 / 30%)')
  glowA.addColorStop(1, 'rgb(255 255 255 / 0%)')
  context.fillStyle = glowA
  context.fillRect(0, 0, width, height)

  const glowB = context.createRadialGradient(
    width * 0.82,
    height * 0.74,
    0,
    width * 0.82,
    height * 0.74,
    width * 0.48
  )
  glowB.addColorStop(0, 'rgb(255 255 255 / 42%)')
  glowB.addColorStop(1, 'rgb(255 255 255 / 0%)')
  context.fillStyle = glowB
  context.fillRect(0, 0, width, height)
}

export function usePaletteBackdrop(palette: PaletteName | null): HTMLCanvasElement | null {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!palette) {
      setCanvas(null)
      return
    }
    const backdrop = document.createElement('canvas')
    const update = (): void => drawBackdrop(backdrop, palette)
    update()
    setCanvas(backdrop)
    return watchBackdropSize(update)
  }, [palette])

  return canvas
}

