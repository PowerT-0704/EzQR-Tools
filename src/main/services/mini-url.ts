import { UI_TEXT_LIMIT } from '../../shared/constants'

export function isSquareLink(text: unknown): text is string {
  if (typeof text !== 'string' || text.length > UI_TEXT_LIMIT || !/^https?:\/\/[^/?#\\]/i.test(text) ||
      /[\s\\]/.test(text) || /^https?:\/\/[^/?#]*@/i.test(text) || /[\uD800-\uDFFF]/u.test(text)) return false
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 32 || code === 127) return false
  }
  if (!URL.canParse(text)) return false
  const url = new URL(text)
  return !url.username && !url.password
}
