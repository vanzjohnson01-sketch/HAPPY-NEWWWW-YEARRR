'use client'

import { useRef, useState } from 'react'
import {
  ChevronDown,
  CloudRain,
  FolderOpen,
  Heart,
  HeartHandshake,
  Images,
  Music2,
  Rocket,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { MusicSnapshot } from '@/lib/show/music'
import type { PresetId } from '@/lib/show/show'

interface ControlDockProps {
  preset: PresetId
  cardsVisible: boolean
  music: MusicSnapshot
  timelineTime: number
  stageIndex: number
  defaultCollapsed?: boolean
  onPreset: (preset: PresetId) => void
  onToggleCards: () => void
  onVolumeChange: (volume: number) => void
  onToggleMute: () => void
  onSelectTrack: (index: number) => void
  onNextTrack: () => void
  onSelectMusicFiles: (files: FileList | null) => void
  onSeekTimeline: (seconds: number) => void
  onReplay: () => void
}

const PRESETS: Array<{ id: PresetId; label: string; name: string; icon: LucideIcon; accent?: string }> = [
  { id: 'rocket', label: 'Rocket', name: 'Solo Rocket Close-Up', icon: Rocket },
  { id: 'finale', label: 'Finale', name: 'Explosive Universe Finale', icon: Sparkles },
  { id: 'heart', label: 'Heart Burst', name: 'Heart Burst', icon: HeartHandshake, accent: 'text-rose-300' },
  { id: 'matrix', label: 'Matrix Rain', name: 'Neon Matrix Rain', icon: CloudRain },
  { id: 'mosaic', label: 'Heart Mosaic', name: 'Heart Mosaic', icon: Heart },
]

const TIMELINE_MAX = 48

const STAGES: Array<{ index: number; at: number; short: string; name: string }> = [
  { index: 0, at: 0, short: 'Intro', name: 'Stage 1 · Intro & Cosmic Rain (0:00)' },
  { index: 1, at: 8, short: 'Launch', name: 'Stage 2 · Supernova Launch (0:08)' },
  { index: 2, at: 16, short: '2027', name: 'Stage 3 · 3D Title Reveal (0:16)' },
  { index: 3, at: 24, short: 'Finale', name: 'Stage 4 · Explosive Universe (0:24)' },
  { index: 4, at: 42, short: 'Free-Roam', name: 'Stage 5 · Interactive Free-Roam (0:42+)' },
]

const iconButton =
  'flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground/90 transition-colors hover:bg-white/12 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground aria-pressed:text-background'

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec))
  const m = Math.floor(clamped / 60)
  const s = clamped % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function ControlDock({
  preset,
  cardsVisible,
  music,
  timelineTime,
  stageIndex,
  defaultCollapsed = true,
  onPreset,
  onToggleCards,
  onVolumeChange,
  onToggleMute,
  onSelectTrack,
  onNextTrack,
  onSelectMusicFiles,
  onSeekTimeline,
  onReplay,
}: ControlDockProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const folderInputRef = useRef<HTMLInputElement | null>(null)
  const effectiveVolume = music.muted ? 0 : music.volume
  const VolumeIcon = effectiveVolume <= 0.005 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2
  const progressPct = Math.min(100, Math.max(0, (timelineTime / TIMELINE_MAX) * 100))
  const currentStage = STAGES[Math.min(STAGES.length - 1, Math.max(0, stageIndex))]

  if (collapsed) {
    return (
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/10 bg-black/40 p-1 opacity-60 backdrop-blur-md transition-opacity hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={onNextTrack}
          aria-label="Next music track"
          title={`Next track (${music.trackTitle})`}
          className="flex size-7 items-center justify-center rounded-full text-foreground/85 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SkipForward className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onToggleMute}
          aria-pressed={music.muted}
          aria-label={music.muted ? 'Unmute sound' : 'Mute sound'}
          title={music.muted ? 'Unmute sound' : 'Mute sound'}
          className="flex size-7 items-center justify-center rounded-full text-foreground/85 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <VolumeIcon className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Show controls"
          title="Show Midnight Spark 3D controls"
          aria-expanded={false}
          className="flex size-7 items-center justify-center rounded-full text-foreground/85 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    )
  }

  return (
    <div
      className="glass ui-enter pointer-events-auto flex w-[min(46rem,calc(100vw-1.5rem))] flex-col gap-2 rounded-2xl px-3 py-2.5 opacity-92 transition-opacity hover:opacity-100"
      role="toolbar"
      aria-label="Midnight Spark 3D show controls"
    >
      {/* Hidden local music folder/file picker fallback for file:// playback */}
      <input
        ref={folderInputRef}
        type="file"
        accept="audio/*"
        multiple
        {...({ webkitdirectory: '' } as Record<string, string>)}
        className="hidden"
        onChange={(event) => {
          onSelectMusicFiles(event.target.files)
          event.target.value = ''
        }}
      />

      {/* Compact Timeline Scrubber with 5-Stage Markers */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2 text-[10px] font-medium tracking-wide text-muted-foreground">
          <div className="flex items-center gap-1.5 truncate">
            <span className="inline-block size-1.5 rounded-full bg-primary shadow-[0_0_8px_var(--gold)]" aria-hidden="true" />
            <span className="truncate text-foreground/90">{currentStage.name}</span>
          </div>
          <span className="shrink-0 font-mono text-[10px] text-foreground/75">
            {formatClock(timelineTime)} / {formatClock(TIMELINE_MAX)}
          </span>
        </div>

        <div className="relative flex items-center py-1">
          {/* Track background + glowing gold-magenta progress fill */}
          <div className="pointer-events-none relative h-1.5 w-full overflow-hidden rounded-full bg-white/12">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-primary to-pink-500 transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Stage marker ticks */}
          {STAGES.map((stage) => {
            const leftPct = (stage.at / TIMELINE_MAX) * 100
            const reached = stageIndex >= stage.index
            return (
              <span
                key={stage.index}
                aria-hidden="true"
                style={{ left: `${leftPct}%` }}
                className={`pointer-events-none absolute top-1/2 z-20 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border transition-transform ${
                  reached
                    ? 'border-white/90 bg-primary shadow-[0_0_8px_rgba(255,200,87,0.85)]'
                    : 'border-white/40 bg-background/90'
                }`}
              />
            )
          })}

          {/* Scrubbable range overlay */}
          <input
            type="range"
            min={0}
            max={TIMELINE_MAX}
            step={0.5}
            value={Math.min(TIMELINE_MAX, timelineTime)}
            onChange={(e) => onSeekTimeline(Number(e.target.value))}
            aria-label="5-stage show timeline scrubber"
            className="timeline-slider absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        <div className="flex items-center justify-between gap-1 text-[9px] tracking-wide text-muted-foreground/80">
          {STAGES.map((stage) => (
            <button
              key={stage.index}
              type="button"
              onClick={() => onSeekTimeline(stage.at)}
              title={`Jump to ${stage.name}`}
              className={`rounded px-1 py-0.5 transition-colors hover:text-foreground ${
                stageIndex === stage.index ? 'font-semibold text-primary' : ''
              }`}
            >
              {stage.short}
            </button>
          ))}
        </div>
      </div>

      {/* Presets, Continuous Audio Controls, Track Selector, Folder Picker, and Replay */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        {/* Scene Preset / Burst Switcher */}
        <div
          className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full bg-secondary/75 p-0.5"
          role="group"
          aria-label="Scene preset switcher"
        >
          {PRESETS.map((item) => {
            const active = preset === item.id
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onPreset(item.id)}
                aria-pressed={active}
                aria-label={item.name}
                title={item.name}
                className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon
                  className={`size-3 ${active ? '' : item.accent ?? ''}`}
                  aria-hidden="true"
                />
                <span className="hidden md:inline">{item.label}</span>
              </button>
            )
          })}
        </div>

        {/* Audio, Mosaic, Replay, and Collapse */}
        <div className="flex flex-wrap items-center gap-1">
          {/* Continuous Volume Control (no stop button) */}
          <div className="flex items-center gap-1 rounded-full bg-white/6 px-2 py-0.5">
            <button
              type="button"
              onClick={onToggleMute}
              aria-pressed={music.muted}
              aria-label={music.muted ? 'Unmute audio' : 'Mute audio'}
              title={music.muted ? 'Unmute audio' : 'Mute audio'}
              className="flex size-5 items-center justify-center text-foreground/85 transition-colors hover:text-foreground"
            >
              <VolumeIcon className="size-3.5" aria-hidden="true" />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={effectiveVolume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Soundtrack volume"
              title={`Volume ${Math.round(effectiveVolume * 100)}%`}
              className="volume-slider w-14 sm:w-16"
            />
          </div>

          {/* Track Selector for multiple songs in ./music/ + Cinematic Synth fallback */}
          <div className="flex items-center gap-1 rounded-full bg-white/6 px-2 py-0.5">
            <Music2 className="size-3 shrink-0 text-primary" aria-hidden="true" />
            <select
              aria-label="Select soundtrack"
              title="Select soundtrack from ./music/"
              value={music.trackIndex}
              onChange={(e) => onSelectTrack(Number(e.target.value))}
              className="max-w-[7.2rem] cursor-pointer truncate bg-transparent text-[11px] font-medium text-foreground/90 focus:outline-none sm:max-w-[9rem]"
            >
              {music.tracks.map((track, idx) => (
                <option key={`${track.url}-${idx}`} value={idx} className="bg-[#0b0b1a] text-foreground">
                  {track.title}
                </option>
              ))}
              <option value={-1} className="bg-[#0b0b1a] text-foreground">
                Cinematic Synth (Live)
              </option>
            </select>
            <button
              type="button"
              onClick={onNextTrack}
              aria-label="Next track"
              title="Crossfade to next track"
              className="flex size-5 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-white/10 hover:text-foreground"
            >
              <SkipForward className="size-3" aria-hidden="true" />
            </button>
          </div>

          {/* Local Folder Picker Fallback */}
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            aria-label="Load local music folder"
            title="Pick local ./music/ folder or audio files"
            className={iconButton}
          >
            <FolderOpen className="size-3.5" aria-hidden="true" />
          </button>

          {/* Floating 3D Greeting/Photo Mosaic Cards Toggle */}
          <button
            type="button"
            onClick={onToggleCards}
            aria-pressed={cardsVisible}
            aria-label={cardsVisible ? 'Hide 3D greeting mosaic' : 'Show 3D greeting mosaic'}
            title={cardsVisible ? 'Hide 2027 / Heart mosaic' : 'Toggle 3D 2027 / Heart mosaic'}
            className={iconButton}
          >
            <Images className="size-3.5" aria-hidden="true" />
          </button>

          {/* Replay Full 5-Stage Sequence */}
          <button
            type="button"
            onClick={onReplay}
            aria-label="Replay 5-stage sequence"
            title="Replay full 5-stage sequence"
            className={iconButton}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
          </button>

          {/* Collapse Control Bar */}
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Collapse controls"
            title="Collapse control bar"
            aria-expanded
            className={iconButton}
          >
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
