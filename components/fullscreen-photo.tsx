'use client'

import { useSyncExternalStore } from 'react'
import { ImageOff } from 'lucide-react'
import {
  getLoadedPhotoUrl,
  getPhotoCacheVersion,
  hasPhotoFailed,
  hasStoredCopy,
  subscribePhotoCache,
} from '@/lib/photo-cache'

/**
 * Shows the best rendition of `src` that is already decoded: the original once
 * ready, otherwise the stored 1280px copy, falling back to a softened 320px
 * placeholder during fast swipes. Loading is driven by the viewer's
 * preload window, so this never starts or races requests itself.
 */
export function FullscreenPhoto({ src, alt }: { src: string; alt: string }) {
  useSyncExternalStore(subscribePhotoCache, getPhotoCacheVersion, getPhotoCacheVersion)

  const full = getLoadedPhotoUrl(src, 'full')
  const display = getLoadedPhotoUrl(src, 'display')
  const shown = full ?? display
  const thumb = shown ? null : getLoadedPhotoUrl(src, 'thumb')
  const fullFailed = hasPhotoFailed(src, 'full')
  const displayFailed = !hasStoredCopy(src, 'display') || hasPhotoFailed(src, 'display')

  if (thumb && !(fullFailed && displayFailed)) {
    return (
      <img
        src={thumb}
        alt={alt}
        draggable={false}
        className="size-full select-none object-contain blur-[2px]"
      />
    )
  }

  if (shown) {
    return (
      <img
        src={shown}
        alt={alt}
        draggable={false}
        className="size-full select-none object-contain"
      />
    )
  }

  if (fullFailed && displayFailed) {
    return (
      <div
        role="img"
        aria-label="Photo unavailable"
        className="flex size-full flex-col items-center justify-center gap-2 text-sm text-white/60"
      >
        <ImageOff aria-hidden="true" className="size-6" />
        Photo unavailable
      </div>
    )
  }

  return (
    <div role="status" className="flex size-full items-center justify-center">
      <span
        aria-hidden="true"
        className="size-6 animate-spin rounded-full border-2 border-white/60 border-t-transparent"
      />
      <span className="sr-only">Loading photo</span>
    </div>
  )
}
