import { readdirSync } from 'node:fs'
import path from 'node:path'
import { NextResponse } from 'next/server'

const MUSIC_DIRS = [path.join(process.cwd(), 'public', 'music'), path.join(process.cwd(), 'music')]
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac)$/i

export async function GET() {
  const seen = new Set<string>()
  const names: string[] = []

  for (const dir of MUSIC_DIRS) {
    try {
      const entries = readdirSync(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isFile() && AUDIO_EXT.test(entry.name) && !seen.has(entry.name)) {
          seen.add(entry.name)
          names.push(entry.name)
        }
      }
    } catch {
      // Directory may not exist in this environment
    }
  }

  names.sort((a, b) => a.localeCompare(b))
  const tracks = names.map((name) => ({
    title: name.replace(AUDIO_EXT, ''),
    url: `/music/${encodeURIComponent(name)}`,
  }))

  return NextResponse.json({ tracks })
}
