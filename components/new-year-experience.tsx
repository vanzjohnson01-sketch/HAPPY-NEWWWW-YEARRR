'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Music2 } from 'lucide-react'
import { CountdownOverlay } from './countdown-overlay'
import { ControlDock } from './control-dock'
import type { MusicStatus } from '@/lib/show/music'
import type { PresetId, ShowPhase, ShowStage } from '@/lib/show/show'

export default function NewYearExperience() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<ShowStage | null>(null)

  const [phase, setPhase] = useState<ShowPhase>('countdown')
  const [countdown, setCountdown] = useState<number | null>(null)
  const [preset, setPreset] = useState<PresetId>('finale')
  const [muted, setMuted] = useState(false)
  const [paused, setPaused] = useState(false)
  const [cardsVisible, setCardsVisible] = useState(false)
  const [musicStatus, setMusicStatus] = useState<MusicStatus>('loading')
  const [trackTitle, setTrackTitle] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    let stage: ShowStage | null = null

    const boot = async () => {
      try {
        const { ShowStage: Stage } = await import('@/lib/show/show')
        if (cancelled || !canvasRef.current) return
        stage = new Stage(canvasRef.current, {
          onPhase: setPhase,
          onCountdown: setCountdown,
          onPreset: setPreset,
          onMusicStatus: (status, title) => {
            setMusicStatus(status)
            setTrackTitle(title)
          },
        })
        stageRef.current = stage
      } catch (error) {
        console.error('Midnight Spark 3D failed to initialize WebGL:', error)
        if (!cancelled) setFailed(true)
      }
    }

    void boot()

    return () => {
      cancelled = true
      stage?.dispose()
      stageRef.current = null
    }
  }, [])

  useEffect(() => {
    if (phase !== 'countdown') setCountdown(null)
  }, [phase])

  const handlePreset = useCallback((next: PresetId) => {
    setPaused(false)
    setCardsVisible(next === 'mosaic')
    stageRef.current?.setPreset(next)
  }, [])

  const handleToggleCards = useCallback(() => {
    setCardsVisible((current) => {
      const next = !current
      stageRef.current?.setCardsVisible(next, preset === 'mosaic' ? 'heart' : '2027')
      return next
    })
  }, [preset])

  const handleLaunchHeart = useCallback(() => {
    stageRef.current?.launchHeartFirework()
  }, [])

  const handleSelectMusicFiles = useCallback((files: FileList | null) => {
    void stageRef.current?.loadMusicFiles(files)
  }, [])

  const handleNextTrack = useCallback(() => {
    void stageRef.current?.nextMusicTrack()
  }, [])

  const handleUnlockMusic = useCallback(() => {
    setMuted(false)
    stageRef.current?.setMuted(false)
    void stageRef.current?.unlockMusic()
  }, [])

  const handleToggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current
      stageRef.current?.setMuted(next)
      return next
    })
  }, [])

  const handleTogglePause = useCallback(() => {
    setPaused((current) => {
      const next = !current
      stageRef.current?.setPaused(next)
      return next
    })
  }, [])

  const handleReplay = useCallback(() => {
    setPaused(false)
    setCardsVisible(false)
    stageRef.current?.startShow()
  }, [])

  const showDock = phase !== 'countdown'
  const showTapForMusic = musicStatus === 'ready' && !muted && !failed

  return (
    <main
      data-phase={phase}
      data-preset={preset}
      data-music={musicStatus}
      className="relative h-dvh w-full overflow-hidden bg-background text-foreground select-none"
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full touch-none"
        role="img"
        aria-label="Midnight Spark 3D interactive Happy New Year 2027 fireworks show"
      />

      <div className="vignette pointer-events-none absolute inset-0" aria-hidden="true" />

      {/* Tiny, non-blocking floating pill when browser autoplay waits for first interaction */}
      {showTapForMusic && (
        <button
          type="button"
          onClick={handleUnlockMusic}
          aria-label="Tap for Music"
          className="glass ui-enter fixed top-4 right-4 z-20 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-foreground/90 transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Music2 className="size-3.5 text-primary" aria-hidden="true" />
          <span>Tap for Music</span>
        </button>
      )}

      {failed && (
        <div className="absolute inset-0 z-30 flex items-center justify-center px-6">
          <div className="glass ui-enter max-w-sm rounded-2xl p-6 text-center">
            <p className="font-display text-lg font-semibold">WebGL could not start</p>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              This show needs hardware-accelerated WebGL. Try opening it in a recent browser with
              graphics acceleration turned on.
            </p>
          </div>
        </div>
      )}

      <CountdownOverlay value={countdown} />

      {showDock && !failed && (
        <div className="pointer-events-none fixed right-3 bottom-3 z-20 flex flex-col items-end gap-1.5 pb-[env(safe-area-inset-bottom)]">
          <ControlDock
            preset={preset}
            muted={muted}
            paused={paused}
            cardsVisible={cardsVisible}
            trackTitle={trackTitle}
            defaultCollapsed
            onPreset={handlePreset}
            onToggleMute={handleToggleMute}
            onTogglePause={handleTogglePause}
            onToggleCards={handleToggleCards}
            onLaunchHeart={handleLaunchHeart}
            onSelectMusicFiles={handleSelectMusicFiles}
            onNextTrack={handleNextTrack}
            onReplay={handleReplay}
          />
        </div>
      )}
    </main>
  )
}
