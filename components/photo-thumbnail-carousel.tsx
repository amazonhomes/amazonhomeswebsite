'use client'

import { useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { LockedImage } from '@/components/locked-image'
import { cn } from '@/lib/utils'
import type { Property } from '@/lib/types'

type Photo = Property['photos'][number]

// Touchscreens (phones, tablets of any width) swipe instead of using arrows.
// Keyed on "coarse" rather than "fine" so environments that report neither
// still get usable arrows.
const TOUCH_QUERY = '(pointer: coarse)'
const WIDE_QUERY = '(min-width: 1024px)'
const NARROW_QUERY = '(max-width: 359px)'

const SWIPE_THRESHOLD_PX = 40
const DIRECTION_LOCK_PX = 8

type Layout = { perPage: number; showArrows: boolean }

const SERVER_LAYOUT: Layout = { perPage: 5, showArrows: true }
let cachedLayout: Layout = SERVER_LAYOUT

function subscribe(onChange: () => void) {
  const queries = [TOUCH_QUERY, WIDE_QUERY, NARROW_QUERY].map((q) => window.matchMedia(q))
  queries.forEach((q) => q.addEventListener('change', onChange))
  return () => queries.forEach((q) => q.removeEventListener('change', onChange))
}

function getLayout(): Layout {
  const touch = window.matchMedia(TOUCH_QUERY).matches
  const wide = window.matchMedia(WIDE_QUERY).matches
  const narrow = window.matchMedia(NARROW_QUERY).matches
  const perPage = !touch && wide ? 5 : narrow ? 3 : 4
  const showArrows = !touch
  // useSyncExternalStore needs a stable reference between unchanged reads.
  if (cachedLayout.perPage !== perPage || cachedLayout.showArrows !== showArrows) {
    cachedLayout = { perPage, showArrows }
  }
  return cachedLayout
}

function useCarouselLayout() {
  return useSyncExternalStore(subscribe, getLayout, () => SERVER_LAYOUT)
}

type Gesture = { id: number; x: number; y: number; axis: 'x' | 'y' | null }

export function PhotoThumbnailCarousel({
  photos,
  activeIndex,
  onSelect,
  isAuthed,
  propertyId,
}: {
  photos: Photo[]
  activeIndex: number
  onSelect: (index: number) => void
  isAuthed: boolean
  propertyId: string
}) {
  const { perPage, showArrows } = useCarouselLayout()
  const pageCount = Math.max(1, Math.ceil(photos.length / perPage))
  const activePage = Math.floor(activeIndex / perPage)

  const [page, setPage] = useState(activePage)
  const [direction, setDirection] = useState<'next' | 'prev' | null>(null)
  const [dragX, setDragX] = useState(0)
  const [synced, setSynced] = useState({ activeIndex, perPage })
  const gesture = useRef<Gesture | null>(null)
  const suppressClick = useRef(false)

  // Follow the selected photo (fullscreen viewer, main-photo arrows) without
  // overriding manual browsing between groups.
  if (synced.activeIndex !== activeIndex || synced.perPage !== perPage) {
    setSynced({ activeIndex, perPage })
    const target = Math.floor(activeIndex / perPage)
    if (target !== page) {
      setDirection(target > page ? 'next' : 'prev')
      setPage(target)
    }
  }

  const currentPage = Math.min(page, pageCount - 1)
  const start = currentPage * perPage
  const visible = photos.slice(start, start + perPage)
  const end = start + visible.length
  const paginated = photos.length > perPage
  const atFirst = currentPage === 0
  const atLast = currentPage >= pageCount - 1

  function goTo(next: number) {
    const clamped = Math.max(0, Math.min(pageCount - 1, next))
    if (clamped === currentPage) return
    setDirection(clamped > currentPage ? 'next' : 'prev')
    setPage(clamped)
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!paginated || e.pointerType === 'mouse' || !e.isPrimary) return
    gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    const dx = e.clientX - g.x
    const dy = e.clientY - g.y
    if (!g.axis) {
      if (Math.abs(dx) < DIRECTION_LOCK_PX && Math.abs(dy) < DIRECTION_LOCK_PX) return
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    }
    if (g.axis !== 'x') return
    // Rubber-band at the ends so there is feedback without a dead page.
    const resisting = (dx > 0 && atFirst) || (dx < 0 && atLast)
    setDragX(resisting ? dx / 4 : dx)
  }

  function endGesture(e: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    gesture.current = null
    if (g.axis === 'x') {
      suppressClick.current = true
      const dx = e.clientX - g.x
      if (!cancelled && Math.abs(dx) >= SWIPE_THRESHOLD_PX) {
        goTo(currentPage + (dx < 0 ? 1 : -1))
      }
    }
    setDragX(0)
  }

  const arrowClass =
    'flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30'

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {paginated && showArrows && (
          <button
            type="button"
            onClick={() => goTo(currentPage - 1)}
            disabled={atFirst}
            aria-label={`Previous ${perPage} photos`}
            className={arrowClass}
          >
            <ChevronLeft className="size-5" />
          </button>
        )}

        <div
          className="min-w-0 flex-1 touch-pan-y select-none overflow-hidden"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => endGesture(e, false)}
          onPointerCancel={(e) => endGesture(e, true)}
          onClickCapture={(e) => {
            if (suppressClick.current) {
              suppressClick.current = false
              e.preventDefault()
              e.stopPropagation()
            }
          }}
        >
          <div
            key={`${currentPage}-${perPage}`}
            className={cn(
              'grid gap-3',
              direction === 'next' && 'animate-in fade-in-50 slide-in-from-right-8 duration-200',
              direction === 'prev' && 'animate-in fade-in-50 slide-in-from-left-8 duration-200',
            )}
            style={{
              gridTemplateColumns: `repeat(${perPage}, minmax(0, 1fr))`,
              transform: dragX ? `translateX(${dragX}px)` : undefined,
              transition: dragX ? 'none' : 'transform 200ms ease-out',
            }}
          >
            {visible.map((photo, offset) => {
              const i = start + offset
              const selected = i === activeIndex
              return (
                <button
                  type="button"
                  key={photo.url + i}
                  onClick={() => onSelect(i)}
                  draggable={false}
                  className={cn(
                    'relative overflow-hidden rounded-md ring-2 transition focus-visible:outline-none focus-visible:ring-ring',
                    selected ? 'ring-accent' : 'ring-transparent hover:opacity-90',
                  )}
                  aria-label={`View photo ${i + 1} of ${photos.length}`}
                  aria-current={selected ? 'true' : undefined}
                >
                  <LockedImage
                    src={photo.url}
                    alt={photo.alt}
                    locked={photo.protected && !isAuthed}
                    previewUrl={photo.previewUrl}
                    propertyId={propertyId}
                    deferSignedUrl={!selected}
                    variant="thumb"
                    className="pointer-events-none aspect-square w-full"
                    compact
                  />
                </button>
              )
            })}
          </div>
        </div>

        {paginated && showArrows && (
          <button
            type="button"
            onClick={() => goTo(currentPage + 1)}
            disabled={atLast}
            aria-label={`Next ${perPage} photos`}
            className={arrowClass}
          >
            <ChevronRight className="size-5" />
          </button>
        )}
      </div>

      {paginated && !showArrows && (
        <div className="flex items-center justify-between gap-3" aria-hidden="true">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-accent transition-all duration-200"
              style={{
                width: `${(visible.length / photos.length) * 100}%`,
                marginLeft: `${(start / photos.length) * 100}%`,
              }}
            />
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {`${start + 1}–${end} of ${photos.length}`}
          </span>
        </div>
      )}

      {paginated && (
        <p className="sr-only" aria-live="polite">
          {`Showing photos ${start + 1} to ${end} of ${photos.length}`}
        </p>
      )}
    </div>
  )
}
