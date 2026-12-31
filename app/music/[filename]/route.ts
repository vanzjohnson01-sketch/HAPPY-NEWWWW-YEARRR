import { createReadStream, statSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { NextRequest, NextResponse } from 'next/server'

const MUSIC_DIRS = [path.join(process.cwd(), 'public', 'music'), path.join(process.cwd(), 'music')]

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params
  const safeName = path.basename(decodeURIComponent(filename))
  const ext = path.extname(safeName).toLowerCase()
  const contentType = MIME_BY_EXT[ext]
  if (!contentType) {
    return new NextResponse('Unsupported audio format', { status: 400 })
  }

  let fullPath = ''
  let stat: ReturnType<typeof statSync> | null = null
  for (const dir of MUSIC_DIRS) {
    const candidate = path.join(dir, safeName)
    if (!candidate.startsWith(dir)) continue
    try {
      const candidateStat = statSync(candidate)
      if (candidateStat.isFile()) {
        fullPath = candidate
        stat = candidateStat
        break
      }
    } catch {
      // Try next directory
    }
  }

  if (!stat || !fullPath) {
    return new NextResponse('Audio file not found', { status: 404 })
  }

  const fileSize = stat.size
  const range = request.headers.get('range')

  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range)
    const start = match ? Math.min(Number(match[1]), fileSize - 1) : 0
    const end = match && match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1
    const chunkSize = end - start + 1
    const stream = Readable.toWeb(createReadStream(fullPath, { start, end })) as ReadableStream

    return new NextResponse(stream, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(chunkSize),
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=3600',
      },
    })
  }

  const stream = Readable.toWeb(createReadStream(fullPath)) as ReadableStream
  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(fileSize),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
