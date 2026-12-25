import { Geist, Sora } from 'next/font/google'

export const displayFont = Sora({
  subsets: ['latin'],
  weight: ['500', '600', '800'],
  variable: '--font-display-raw',
  display: 'swap',
})

export const uiFont = Geist({
  subsets: ['latin'],
  variable: '--font-ui-raw',
  display: 'swap',
})

export const DISPLAY_FONT_FAMILY = `${displayFont.style.fontFamily}, ui-sans-serif, system-ui, sans-serif`
