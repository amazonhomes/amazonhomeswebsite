'use client'

import {
  useEffect,
  useRef,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
  type TouchEvent,
} from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { FullscreenPhoto } from '@/components/fullscreen-photo'
import { LockedImage } from '@/components/locked-image'
import { hasStoredCopy, setPhotoLoadWindow, type PhotoLoadJob } from '@/lib/photo-cache'
import { cn } from '@/lib/utils'
import type { Property } from '@/lib/types'

type Photo = Property['photos'][number]

const SWIPE_MIN_DISTANCE = 50
const PRELOAD_AHEAD = 4
const PRELOAD_BEHIND = 2
// 320px copies are tiny, so they reach further ahead than fast swipes can.
const THUMB_AHEAD = 12

// Current photo first (placeholder, sharp copy, then original), then 1280px
// copies in the direction of travel interleaved with a short tail behind, then
// placeholders further ahead. Only the current photo's original is ever fetched.
function buildLoadWindow(
  photos: Photo[],
  current: number,
  direction: 1 | -1,
  isAuthed: boolean,
  propertyId: string,
): PhotoLoadJob[] {
  const total = photos.length
  const at = (offset: number) => (((current + offset) % total) + total) % total
  const order = [0]
  for (let step = 1; step <= PRELOAD_AHEAD; step++) {
    order.push(direction * step)
    if (step <= PRELOAD_BEHIND) order.push(-direction * step)
  }

  const thumbOrder = [...order]
  for (let step = PRELOAD_AHEAD + 1; step <= THUMB_AHEAD; step++) thumbOrder.push(direction * step)

  const visible = (offsets: number[]) => {
  const seen = new Set<number>()
  const result: Photo[] = []
  for (const offset of offsets) {
  const i = at(offset)
  if (seen.has(i)) continue
  seen.add(i)
  if (photos[i].protected && !isAuthed) continue
  result.push(photos[i])
  }
  return result
  }

  // Placeholders are tiny and are what keeps fast swipes off the spinner, so
  // they all go ahead of the heavier 1280px copies; the current photo's sharp
  // copy is the one exception. Loaded items drop out when the window is rebuilt.
  const jobs: PhotoLoadJob[] = []
  const current0 = visible([0])[0]
  if (current0) {
  if (hasStoredCopy(current0.url, 'thumb')) jobs.push({ propertyId, src: current0.url, variant: 'thumb' })
  if (hasStoredCopy(current0.url, 'display')) jobs.push({ propertyId, src: current0.url, variant: 'display' })
  }
  for (const p of visible(thumbOrder)) {
  if (p === current0) continue
  if (hasStoredCopy(p.url, 'thumb')) jobs.push({ propertyId, src: p.url, variant: 'thumb' })
  }
  if (current0) jobs.push({ propertyId, src: current0.url, variant: 'full' })
  for (const p of visible(order)) {
  if (p === current0) continue
  if (hasStoredCopy(p.url, 'display')) jobs.push({ propertyId, src: p.url, variant: 'display' })
  }
  return jobs
}

export function PropertyPhotoViewer({
  open,
  onOpenChange,
  photos,
  index,
  onIndexChange,
  isAuthed,
  propertyId,
  title,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  photos: Photo[]
  index: number
  onIndexChange: Dispatch<SetStateAction<number>>
  isAuthed: boolean
  propertyId: string
  title: string
}) {
  const total = photos.length
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const previousIndex = useRef<number | null>(null)
  const direction = useRef<1 | -1>(1)
  const current = total === 0 ? 0 : Math.min(Math.max(index, 0), total - 1)
  const isLocked = (p: Photo) => p.protected && !isAuthed

  useEffect(() => {
    if (!open || total === 0) {
      previousIndex.current = null
      setPhotoLoadWindow([])
      return
    }
    const prev = previousIndex.current
    if (prev !== null && prev !== current) {
      const forward = (current - prev + total) % total
      direction.current = forward <= total - forward ? 1 : -1
    }
    previousIndex.current = current
    setPhotoLoadWindow(buildLoadWindow(photos, current, direction.current, isAuthed, propertyId))
  }, [open, current, total, photos, isAuthed, propertyId])

  if (total === 0) return null

  const photo = photos[current]

  // Functional update so rapid clicks/keypresses never act on a stale index.
  const go = (delta: number) => {
    if (total < 2) return
    onIndexChange((i) => (((i + delta) % total) + total) % total)
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      go(1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      go(-1)
    }
  }

  function onTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1) {
      touchStart.current = null
      return
    }
    const t = e.touches[0]
    touchStart.current = { x: t.clientX, y: t.clientY }
  }

  function onTouchMove(e: TouchEvent<HTMLDivElement>) {
    // A second finger means pinch-zoom, not a swipe.
    if (e.touches.length > 1) touchStart.current = null
  }

  function onTouchEnd(e: TouchEvent<HTMLDivElement>) {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) >= SWIPE_MIN_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) {
      go(dx < 0 ? 1 : -1)
    }
  }

  const navButton =
    'flex size-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onKeyDown={onKeyDown}
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-black p-0 text-white ring-0 data-open:zoom-in-100 data-closed:zoom-out-100 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{`${title} photos`}</DialogTitle>
        <DialogDescription className="sr-only">
          Use the left and right arrow keys or swipe to move between photos. Press Escape to close.
        </DialogDescription>

        <header className="flex items-center justify-between gap-4 px-4 py-3">
          <p className="text-sm font-medium tabular-nums" aria-live="polite" aria-atomic="true">
            {current + 1} of {total}
          </p>
          <p className="hidden min-w-0 flex-1 truncate text-center text-sm text-white/70 sm:block">
            {isLocked(photo) ? 'Protected photo' : photo.alt}
          </p>
          <DialogClose className={navButton} aria-label="Close photo viewer">
            <X className="size-5" />
          </DialogClose>
        </header>

        <div className="relative flex min-h-0 flex-1 items-center gap-4 px-2 sm:px-4">
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={total < 2}
            aria-label="Previous photo"
            className={cn(navButton, 'hidden sm:flex')}
          >
            <ChevronLeft className="size-6" />
          </button>

          <div
            className="relative size-full min-w-0 touch-pinch-zoom"
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={() => {
              touchStart.current = null
            }}
          >
            {isLocked(photo) ? (
              <LockedImage
                src={photo.url}
                alt={photo.alt}
                locked
                previewUrl={photo.previewUrl}
                propertyId={propertyId}
                priority
                variant="full"
                fit="contain"
                tone="dark"
                className="size-full"
              />
            ) : (
              <FullscreenPhoto src={photo.url} alt={photo.alt} />
            )}
          </div>

          <button
            type="button"
            onClick={() => go(1)}
            disabled={total < 2}
            aria-label="Next photo"
            className={cn(navButton, 'hidden sm:flex')}
          >
            <ChevronRight className="size-6" />
          </button>
        </div>

        <footer className="flex items-center justify-between gap-4 px-4 py-3 sm:hidden">
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={total < 2}
            aria-label="Previous photo"
            className={navButton}
          >
            <ChevronLeft className="size-6" />
          </button>
          <p className="min-w-0 flex-1 truncate text-center text-sm text-white/70">
            {isLocked(photo) ? 'Protected photo' : photo.alt}
          </p>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={total < 2}
            aria-label="Next photo"
            className={navButton}
          >
            <ChevronRight className="size-6" />
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
