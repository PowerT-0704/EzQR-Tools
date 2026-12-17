// A resize may deliver several events per frame. Each live canvas only needs
// one redraw at the final size, with the same HTMLCanvasElement as the source.
export function watchBackdropSize(draw: () => void): () => void {
  let frame: number | undefined
  const schedule = (): void => {
    if (frame !== undefined) return
    frame = window.requestAnimationFrame(() => {
      frame = undefined
      draw()
    })
  }
  window.addEventListener('resize', schedule)
  return () => {
    window.removeEventListener('resize', schedule)
    if (frame !== undefined) window.cancelAnimationFrame(frame)
  }
}
