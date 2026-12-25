'use client'

import { useRef, useState } from 'react'
import {
  ChevronDown,
  CloudRain,
  FolderOpen,
  Heart,
  HeartHandshake,
  Images,
  Pause,
  Play,
  Rocket,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { PresetId } from '@/lib/show/show'

interface ControlDockProps {
  preset: PresetId
  muted: boolean
  paused: boolean
  cardsVisible: boolean
  trackTitle: string | null
  defaultCollapsed?: boolean
  onPreset: (preset: PresetId) => void
  onToggleMute: () => void
  onTogglePause: () => void
  onToggleCards: () => void
  onLaunchHeart: () => void
  onSelectMusicFiles: (files: FileList | null) => void
  onNextTrack: () => void
  onReplay: () => void
}

const PRESETS: Array<{ id: PresetId; label: string; name: string; icon: LucideIcon }> = [
  { id: 'rocket', label: 'Rocket', name: 'Solo Rocket Close-Up', icon: Rocket },
  { id: 'finale', label: 'Finale', name: 'Explosive Universe Finale', icon: Sparkles },
  { id: 'matrix', label: 'Rain', name: 'Neon Matrix Rain', icon: CloudRain },
  { id: 'mosaic', label: 'Heart', name: 'Heart Mosaic', icon: Heart },
]

const iconButton =
  'flex size-7 items-center justify-center rounded-full text-muted-foreground/85 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground aria-pressed:text-background'

export function ControlDock({
  preset,
  muted,
  paused,
  cardsVisible,
  trackTitle,
  defaultCollapsed = true,
  onPreset,
  onToggleMute,
  onTogglePause,
  onToggleCards,
  onLaunchHeart,
  onSelectMusicFiles,
  onNextTrack,
  onReplay,
}: ControlDockProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const folderInputRef = useRef<HTMLInputElement | null>(null)

  if (collapsed) {
    return (
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-full bg-black/35 p-1 opacity-55 backdrop-blur-md transition-opacity hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={onNextTrack}
          aria-label="Next music track"
          title={trackTitle ? `Next track (${trackTitle})` : 'Next music track'}
          className="flex size-7 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SkipForward className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onToggleMute}
          aria-pressed={muted}
          aria-label={muted ? 'Unmute sound' : 'Mute sound'}
          title={muted ? 'Unmute sound' : 'Mute sound'}
          className="flex size-7 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {muted ? <VolumeX className="size-3.5" aria-hidden="true" /> : <Volume2 className="size-3.5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Show controls"
          title="Show controls"
          aria-expanded={false}
          className="flex size-7 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    )
  }

  return (
    <div
      className="glass ui-enter pointer-events-auto flex max-w-[calc(100vw-1.5rem)] items-center gap-1 overflow-x-auto rounded-full px-1.5 py-1 opacity-85 transition-opacity hover:opacity-100"
      role="toolbar"
      aria-label="Midnight Spark 3D show controls"
    >
      {/* Hidden local music folder/file picker fallback */}
      <input
        ref={folderInputRef}
        type="file"
        accept="audio/*"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(event) => {
          onSelectMusicFiles(event.target.files)
          event.target.value = ''
        }}
      />

      <div
        className="flex shrink-0 items-center gap-0.5 rounded-full bg-secondary/65 p-0.5"
        role="group"
        aria-label="Scene preset"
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
              className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="size-3" aria-hidden="true" />
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          )
        })}
      </div>

      <span className="h-4 w-px shrink-0 bg-border/80" aria-hidden="true" />

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onLaunchHeart}
          aria-label="Launch Heart Firework"
          title="Launch Balanced Heart Firework"
          className={iconButton}
        >
          <HeartHandshake className="size-3.5 text-rose-300" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onToggleCards}
          aria-pressed={cardsVisible}
          aria-label={cardsVisible ? 'Hide 2027 memory mosaic' : 'Show 2027 memory mosaic'}
          title={cardsVisible ? 'Hide 2027 mosaic' : '2027 Memory Mosaic'}
          className={iconButton}
        >
          <Images className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => folderInputRef.current?.click()}
          aria-label="Pick local music folder"
          title={trackTitle ? `Load music folder (Now: ${trackTitle})` : 'Load local music folder'}
          className={iconButton}
        >
          <FolderOpen className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onNextTrack}
          aria-label="Next music track"
          title={trackTitle ? `Next track (Now: ${trackTitle})` : 'Next music track'}
          className={iconButton}
        >
          <SkipForward className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onTogglePause}
          aria-pressed={paused}
          aria-label={paused ? 'Play show' : 'Pause show'}
          title={paused ? 'Play' : 'Pause'}
          className={iconButton}
        >
          {paused ? <Play className="size-3.5" aria-hidden="true" /> : <Pause className="size-3.5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={onReplay}
          aria-label="Replay 5-stage show"
          title="Replay show"
          className={iconButton}
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onToggleMute}
          aria-pressed={muted}
          aria-label={muted ? 'Unmute sound' : 'Mute sound'}
          title={muted ? 'Unmute sound' : 'Mute sound'}
          className={iconButton}
        >
          {muted ? (
            <VolumeX className="size-3.5" aria-hidden="true" />
          ) : (
            <Volume2 className="size-3.5" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          aria-label="Collapse controls"
          title="Collapse controls"
          aria-expanded
          className={iconButton}
        >
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
