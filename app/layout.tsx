import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { displayFont, uiFont } from '@/lib/fonts'
import './globals.css'

const title = 'Midnight Spark 3D — Happy New Year 2027'
const description =
  'Interactive 3D WebGL Happy New Year 2027 celebration featuring neon Matrix rain, 3D countdown, close-up rocket launches, metallic 3D typography, panoramic fireworks, and a glowing memory mosaic.'

export const metadata: Metadata = {
  title,
  description,
  applicationName: 'Midnight Spark 3D',
  keywords: ['Midnight Spark 3D', 'Happy New Year 2027', '3D fireworks', 'New Year countdown', 'WebGL', 'Three.js'],
  openGraph: {
    title,
    description,
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
  },
  icons: {
    icon: [
      { url: '/icon-light-32x32.png', media: '(prefers-color-scheme: light)' },
      { url: '/icon-dark-32x32.png', media: '(prefers-color-scheme: dark)' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'dark',
  themeColor: '#04040b',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className={`${displayFont.variable} ${uiFont.variable} bg-background`}>
      <body className="bg-background font-sans text-foreground antialiased">
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
