'use client'

import { useRef, type Dispatch, type KeyboardEvent, type SetStateAction, type TouchEvent } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { LockedImage } from '@/components/locked-image'
import { cn } from '@/lib/utils'
import type { Property } from '@/lib/types'

type Photo = Property['photos'][number]

const SWIPE_MIN_DISTANCE = 50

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

  if (total === 0) return null

  const current = Math.min(Math.max(index, 0), total - 1)
  const photo = photos[current]
  const isLocked = (p: Photo) => p.protected && !isAuthed

  // Functional update so rapid clicks/keypresses never act on a stale index.
  const go = (delta: number) => {
    if (total < 2) return
    onIndexChange((i) => (((i + delta) % total) + total) % total)
  }

  const neighborIndexes =
    total > 1 ? Array.from(new Set([(current + 1) % total, (current - 1 + total) % total])) : []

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
            <div key={current} className="size-full animate-in fade-in-0 duration-200">
              <LockedImage
                src={photo.url}
                alt={photo.alt}
                locked={isLocked(photo)}
                previewUrl={photo.previewUrl}
                propertyId={propertyId}
                priority
                variant="full"
                fit="contain"
                tone="dark"
                className="size-full"
              />
            </div>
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

         {/* Warm the neighbours' page-size renditions (and signed URLs) so stepping shows
            a sharp image instantly while the full original streams in. */}
        <div inert aria-hidden="true" className="pointer-events-none absolute size-px overflow-hidden opacity-0">
          {neighborIndexes.map((i) => (
            <LockedImage
              key={i}
              src={photos[i].url}
              alt=""
              locked={isLocked(photos[i])}
              previewUrl={photos[i].previewUrl}
              propertyId={propertyId}
              priority
              compact
              className="size-px"
            />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}