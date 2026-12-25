import { readdirSync } from 'node:fs'
import path from 'node:path'
import { NextResponse } from 'next/server'

const MUSIC_DIR = path.join(process.cwd(), 'music')
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac)$/i

export async function GET() {
  try {
    const entries = readdirSync(MUSIC_DIR, { withFileTypes: true })
    const tracks = entries
      .filter((e) => e.isFile() && AUDIO_EXT.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({
        title: e.name.replace(AUDIO_EXT, ''),
        url: `./music/${encodeURIComponent(e.name)}`,
      }))
    return NextResponse.json({ tracks })
  } catch {
    return NextResponse.json({ tracks: [] })
  }
}
