import type { ComponentProps } from 'react'
import { PlasmaButton, PlasmaSlider } from '@cruxgarden/plasma-ui'

// The same semantic HTML works with the liquid canvas and the CSS glass theme.
export { Plasma } from '@cruxgarden/plasma-ui'

export function navigateVerticalTabs(event: React.KeyboardEvent<HTMLDivElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const from = tabs.findIndex((tab) => tab === event.target)
  if (from < 0) return
  const index = {
    ArrowUp: (from + tabs.length - 1) % tabs.length,
    ArrowDown: (from + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1
  }[event.key]
  if (index === undefined) return
  event.preventDefault()
  tabs[index]?.focus()
  tabs[index]?.click()
}

export function GlassButton(
  props: ComponentProps<typeof PlasmaButton>
): React.JSX.Element {
  return <PlasmaButton {...props} fuse={false} />
}

export function GlassSlider(
  props: ComponentProps<typeof PlasmaSlider>
): React.JSX.Element {
  return <PlasmaSlider {...props} fuse={false} />
}

