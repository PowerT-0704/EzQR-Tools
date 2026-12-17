import { useEffect, useLayoutEffect, useState } from 'react'
import type { AppearanceSettings } from '../../../shared/types'
import { paletteStyle } from './appearance'

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = (): void => setMatches(media.matches)
    media.addEventListener('change', update)
    update()
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}

export function useLiquidCanvas(appearance: AppearanceSettings): boolean {
  const solid = useMediaQuery('(prefers-reduced-transparency: reduce), (forced-colors: active)')
  return appearance.style !== 'glass' && !solid
}

export function useAppearanceTheme(appearance: AppearanceSettings): void {
  const { style = 'liquid', tone = 'light', palette, material } = appearance
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const dark = style === 'glass' && (tone === 'dark' || (tone === 'system' && systemDark))

  // The settings, history and message portals are siblings of #root.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.style = style
    root.dataset.tone = dark ? 'dark' : 'light'
    root.dataset.palette = palette
    for (const [name, value] of Object.entries(paletteStyle(palette))) {
      if (style === 'liquid') root.style.setProperty(name, value)
      else root.style.removeProperty(name)
    }
  }, [style, dark, palette])

  useLayoutEffect(() => {
    if (style !== 'glass') return
    const css = document.documentElement.style
    css.setProperty('--frost-radius', `${material.backgroundBlur}px`)
    css.setProperty('--frost-mix', `${Math.round(35 + material.frost * 60)}%`)
    css.setProperty('--edge-depth', `${material.refraction}px`)
    css.setProperty('--edge-color', `${Math.round(material.dispersion * 12)}%`)
    css.setProperty('--edge-light', `${Math.round(material.highlight * 60)}%`)
    css.setProperty('--lift', `${8 + material.elevation * 20}px`)
    css.setProperty('--glint-time', `${320 + material.viscosity * 400}ms`)
  }, [material, style])

  useEffect(() => {
    if (style !== 'glass') return
    const root = document.documentElement
    let timer: number | undefined
    const suspend = (): void => {
      if (timer === undefined) root.dataset.interacting = ''
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        delete root.dataset.interacting
        timer = undefined
      }, 160)
    }
    window.addEventListener('resize', suspend)
    document.addEventListener('scroll', suspend, { capture: true, passive: true })
    document.addEventListener('wheel', suspend, { capture: true, passive: true })
    return () => {
      window.removeEventListener('resize', suspend)
      document.removeEventListener('scroll', suspend, true)
      document.removeEventListener('wheel', suspend, true)
      window.clearTimeout(timer)
      delete root.dataset.interacting
    }
  }, [style])
}
