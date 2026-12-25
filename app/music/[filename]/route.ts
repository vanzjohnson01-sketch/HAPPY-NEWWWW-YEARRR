import { createReadStream, statSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { NextRequest, NextResponse } from 'next/server'

const MUSIC_DIR = path.join(process.cwd(), 'music')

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

  const fullPath = path.join(MUSIC_DIR, safeName)
  if (!fullPath.startsWith(MUSIC_DIR)) {
    return new NextResponse('Forbidden', { status: 403 })
  }

  let stat: ReturnType<typeof statSync>
  try {
    stat = statSync(fullPath)
    if (!stat.isFile()) return new NextResponse('Not found', { status: 404 })
  } catch {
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
