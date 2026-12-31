'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Sparkles, Volume2 } from 'lucide-react'
import { CountdownOverlay } from './countdown-overlay'
import { ControlDock } from './control-dock'
import { MUSIC_CONFIG, type MusicSnapshot } from '@/lib/show/music'
import type { PresetId, ShowPhase, ShowStage } from '@/lib/show/show'

const INITIAL_MUSIC: MusicSnapshot = {
  status: 'loading',
  needsGesture: false,
  tracks: MUSIC_CONFIG.map((t) => ({ title: t.title, url: t.url })),
  trackIndex: 0,
  trackTitle: MUSIC_CONFIG[0]?.title ?? 'Midnight Spark',
  volume: 0.85,
  muted: false,
  isSynthFallback: false,
}

export default function NewYearExperience() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<ShowStage | null>(null)

  const [phase, setPhase] = useState<ShowPhase>('countdown')
  const [countdown, setCountdown] = useState<number | null>(null)
  const [preset, setPreset] = useState<PresetId>('finale')
  const [cardsVisible, setCardsVisible] = useState(false)
  const [music, setMusic] = useState<MusicSnapshot>(INITIAL_MUSIC)
  const [timelineTime, setTimelineTime] = useState(0)
  const [stageIndex, setStageIndex] = useState(0)
  const [failed, setFailed] = useState(false)
  const [welcomeDismissed, setWelcomeDismissed] = useState(false)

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
          onMusicSnapshot: setMusic,
          onTimeline: (t, idx) => {
            setTimelineTime(t)
            setStageIndex(idx)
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
    setCardsVisible(next === 'mosaic')
    stageRef.current?.setPreset(next)
  }, [])

  const handleToggleCards = useCallback(() => {
    setCardsVisible((current) => {
      const next = !current
      stageRef.current?.setCardsVisible(next, preset === 'mosaic' || preset === 'heart' ? 'heart' : '2027')
      return next
    })
  }, [preset])

  const handleVolumeChange = useCallback((volume: number) => {
    stageRef.current?.setVolume(volume)
  }, [])

  const handleToggleMute = useCallback(() => {
    stageRef.current?.setMuted(!music.muted)
  }, [music.muted])

  const handleSelectTrack = useCallback((index: number) => {
    void stageRef.current?.selectMusicTrack(index)
  }, [])

  const handleNextTrack = useCallback(() => {
    void stageRef.current?.nextMusicTrack()
  }, [])

  const handleSelectMusicFiles = useCallback((files: FileList | null) => {
    void stageRef.current?.loadMusicFiles(files)
  }, [])

  const handleSeekTimeline = useCallback((seconds: number) => {
    setCardsVisible(false)
    stageRef.current?.seekSequence(seconds)
  }, [])

  useEffect(() => {
    if (music.status === 'playing' && !music.needsGesture) {
      setWelcomeDismissed(true)
    }
  }, [music.status, music.needsGesture])

  const handleBeginWithSound = useCallback(() => {
    setWelcomeDismissed(true)
    stageRef.current?.beginWithSound()
  }, [])

  const handleBeginMuted = useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    setWelcomeDismissed(true)
    stageRef.current?.beginMuted()
  }, [])

  const handleUnlockSound = useCallback(() => {
    setWelcomeDismissed(true)
    stageRef.current?.setMuted(false)
    void stageRef.current?.unlockMusic()
  }, [])

  const handleReplay = useCallback(() => {
    setWelcomeDismissed(true)
    setCardsVisible(false)
    stageRef.current?.startShow()
  }, [])

  const showWelcomeSoundPrompt = !failed && !welcomeDismissed && music.needsGesture && !music.muted
  const showTapForSound = !failed && welcomeDismissed && music.needsGesture && !music.muted

  return (
    <main
      data-phase={phase}
      data-preset={preset}
      data-music={music.status}
      className="relative h-dvh w-full overflow-hidden bg-background text-foreground select-none"
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full touch-none"
        role="img"
        aria-label="Midnight Spark 3D interactive Happy New Year 2027 fireworks show"
      />

      <div className="vignette pointer-events-none absolute inset-0" aria-hidden="true" />

      {/* Full-screen Tap-to-Start Sound & Music prompt for mobile / QR-code browsers that block autoplay */}
      {showWelcomeSoundPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Start Happy New Year 2027 with sound and music"
          onClick={handleBeginWithSound}
          className="fixed inset-0 z-30 flex cursor-pointer flex-col items-center justify-center bg-background/45 px-6 backdrop-blur-[4px] transition-opacity duration-500"
        >
          <div className="glass ui-enter relative flex max-w-sm flex-col items-center rounded-3xl px-7 py-8 text-center">
            <div
              className="pointer-events-none absolute -inset-px -z-10 rounded-3xl bg-gradient-to-br from-primary/30 via-accent/20 to-cyan/25 opacity-70 blur-xl"
              aria-hidden="true"
            />
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-medium tracking-[0.2em] text-primary uppercase">
              <Sparkles className="size-3" aria-hidden="true" />
              Happy New Year
            </span>
            <h1 className="text-chrome mt-3 font-display text-6xl font-bold tracking-tight sm:text-7xl">
              2027
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-foreground/80">
              Tap anywhere to launch the 3D fireworks show with full soundtrack &amp; sound effects.
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                handleBeginWithSound()
              }}
              className="mt-6 inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-primary via-amber-300 to-primary px-6 py-3 text-sm font-semibold text-primary-foreground shadow-[0_0_28px_rgba(255,200,87,0.45)] transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Volume2 className="size-4 animate-pulse" aria-hidden="true" />
              <span>Start with Sound &amp; Music</span>
            </button>
            <button
              type="button"
              data-no-audio-unlock="true"
              onClick={handleBeginMuted}
              className="mt-3 text-xs text-muted-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              Continue without sound
            </button>
          </div>
        </div>
      )}

      {/* Compact corner pill if audio is paused later (e.g. after app switch or lock screen) */}
      <button
        type="button"
        onClick={handleUnlockSound}
        aria-label="Tap for Sound"
        aria-hidden={!showTapForSound}
        tabIndex={showTapForSound ? 0 : -1}
        className={`glass fixed top-4 right-4 z-20 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-foreground/95 transition-all duration-500 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          showTapForSound ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'
        }`}
      >
        <Volume2 className="size-3.5 text-primary" aria-hidden="true" />
        <span>Tap for Sound</span>
      </button>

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

      {!failed && (
        <div className="pointer-events-none fixed right-3 bottom-3 z-20 flex flex-col items-end gap-1.5 pb-[env(safe-area-inset-bottom)]">
          <ControlDock
            preset={preset}
            cardsVisible={cardsVisible}
            music={music}
            timelineTime={timelineTime}
            stageIndex={stageIndex}
            defaultCollapsed
            onPreset={handlePreset}
            onToggleCards={handleToggleCards}
            onVolumeChange={handleVolumeChange}
            onToggleMute={handleToggleMute}
            onSelectTrack={handleSelectTrack}
            onNextTrack={handleNextTrack}
            onSelectMusicFiles={handleSelectMusicFiles}
            onSeekTimeline={handleSeekTimeline}
            onReplay={handleReplay}
          />
        </div>
      )}
    </main>
  )
}
