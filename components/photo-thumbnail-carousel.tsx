'use client'

import { useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { LockedImage } from '@/components/locked-image'
import { cn } from '@/lib/utils'
import type { Property } from '@/lib/types'

type Photo = Property['photos'][number]

const MOBILE_QUERY = '(max-width: 639px)'
const TABLET_QUERY = '(max-width: 1023px)'

function subscribe(onChange: () => void) {
  const queries = [window.matchMedia(MOBILE_QUERY), window.matchMedia(TABLET_QUERY)]
  queries.forEach((q) => q.addEventListener('change', onChange))
  return () => queries.forEach((q) => q.removeEventListener('change', onChange))
}

function getPerPage() {
  if (window.matchMedia(MOBILE_QUERY).matches) return 2
  if (window.matchMedia(TABLET_QUERY).matches) return 4
  return 5
}

function useThumbnailsPerPage() {
  return useSyncExternalStore(subscribe, getPerPage, () => 5)
}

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
  const perPage = useThumbnailsPerPage()
  const pageCount = Math.max(1, Math.ceil(photos.length / perPage))
  const activePage = Math.floor(activeIndex / perPage)

  const [page, setPage] = useState(activePage)
  const [synced, setSynced] = useState({ activeIndex, perPage })

  // Follow the selected photo (e.g. when stepping in the fullscreen viewer or
  // the main-photo arrows) without overriding manual browsing between groups.
  if (synced.activeIndex !== activeIndex || synced.perPage !== perPage) {
    setSynced({ activeIndex, perPage })
    setPage(activePage)
  }

  const currentPage = Math.min(page, pageCount - 1)
  const start = currentPage * perPage
  const visible = photos.slice(start, start + perPage)
  const end = start + visible.length
  const paginated = photos.length > perPage

  const arrowClass =
    'flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30'

  return (
    <div className="flex items-center gap-2">
      {paginated && (
        <button
          type="button"
          onClick={() => setPage(currentPage - 1)}
          disabled={currentPage === 0}
          aria-label={`Previous ${perPage} photos`}
          className={arrowClass}
        >
          <ChevronLeft className="size-5" />
        </button>
      )}

      <div
        className="grid min-w-0 flex-1 gap-3"
        style={{ gridTemplateColumns: `repeat(${perPage}, minmax(0, 1fr))` }}
      >
        {visible.map((photo, offset) => {
          const i = start + offset
          const selected = i === activeIndex
          return (
            <button
              type="button"
              key={photo.url + i}
              onClick={() => onSelect(i)}
              className={cn(
                'relative overflow-hidden rounded-md ring-2 transition focus-visible:outline-none focus-visible:ring-ring',
                selected ? 'ring-accent' : 'ring-transparent',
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
                className="aspect-square w-full"
                compact
              />
            </button>
          )
        })}
      </div>

      {paginated && (
        <button
          type="button"
          onClick={() => setPage(currentPage + 1)}
          disabled={currentPage >= pageCount - 1}
          aria-label={`Next ${perPage} photos`}
          className={arrowClass}
        >
          <ChevronRight className="size-5" />
        </button>
      )}

      {paginated && (
        <p className="sr-only" aria-live="polite">
          {`Showing photos ${start + 1} to ${end} of ${photos.length}`}
        </p>
      )}
    </div>
  )
}