'use client'

/** Screen-reader live region mirroring the in-scene 3D countdown beats. */
export function CountdownOverlay({ value }: { value: number | null }) {
  if (value === null) return null
  return (
    <div className="sr-only" role="status" aria-live="assertive">
      Countdown {value}
    </div>
  )
}
