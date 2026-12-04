'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { ImageOff, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { isPrivateStoragePath } from '@/lib/property-images'

// Throw on failure (rather than resolving null) so SWR treats it as an error
// and applies its bounded retry instead of caching a permanent miss.
async function fetchSignedUrl(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Signed URL request failed: ${res.status}`)
  const data = (await res.json().catch(() => null)) as { url?: string } | null
  if (!data?.url) throw new Error('Signed URL missing from response')
  return data.url
}

// Shared across every instance (main photo, thumbnails, viewer, preloaders) so
// an image that finished loading anywhere never shows a spinner again.
const loadedImageKeys = new Set<string>()

export function LockedImage({
  src,
  alt,
  locked,
  previewUrl,
  propertyId,
  className,
  compact = false,
  deferSignedUrl = false,
  priority = false,
  fit = 'cover',
  tone = 'light',
}: {
  src: string
  alt: string
  locked: boolean
  /** Safe low-res/blurred stand-in shown when `locked`. The full-resolution
   *  `src` is never rendered while locked, so the original stays private. */
  previewUrl?: string | null
  /** Required to resolve a protected original stored as a private Storage path
   *  into a short-lived signed URL (authenticated viewers only). */
  propertyId?: string
  className?: string
  compact?: boolean
  /** Defer private signed-URL work for offscreen thumbnail instances. */
  deferSignedUrl?: boolean
  priority?: boolean
   /** `contain` letterboxes the whole photo (fullscreen viewer); `cover` crops. */
  fit?: 'cover' | 'contain'
  /** `dark` styles the loading and fallback states for the black fullscreen viewer. */
  tone?: 'light' | 'dark'
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [isNearViewport, setIsNearViewport] = useState(!deferSignedUrl)
  const [failedSignedUrl, setFailedSignedUrl] = useState<string | null>(null)
  const [failedPublicSrc, setFailedPublicSrc] = useState<string | null>(null)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)

  useEffect(() => {
    if (!deferSignedUrl) {
      setIsNearViewport(true)
      return
    }

    const element = containerRef.current
    if (!element) return
    if (typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setIsNearViewport(true)
        observer.disconnect()
      },
      { rootMargin: '250px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [deferSignedUrl])

  const isProtectedPrivatePath = !locked && isPrivateStoragePath(src)
  const shouldLoadSignedUrl = !deferSignedUrl || isNearViewport
  const needsSignedUrl = isProtectedPrivatePath && Boolean(propertyId) && shouldLoadSignedUrl
  const { data: signedUrl, error: signedUrlError, mutate } = useSWR(
    needsSignedUrl
      ? `/api/property-images/signed-url?propertyId=${encodeURIComponent(
          propertyId as string,
        )}&path=${encodeURIComponent(src)}`
      : null,
    fetchSignedUrl,
    { revalidateOnFocus: false, refreshInterval: 8 * 60 * 1000, errorRetryCount: 2 },
  )

  // If a signed URL fails to load (e.g. it expired while the tab slept),
  // re-sign exactly once per URL. A genuinely missing object falls back to a
  // quiet unavailable state instead of looping on fresh tokens.
  const resignedPaths = useRef(new Set<string>())
  const handleImageError = () => {
    if (!isProtectedPrivatePath) {
      setFailedPublicSrc(locked ? previewUrl || '/placeholder.svg' : src || '/placeholder.svg')
      return
    }
    if (!needsSignedUrl || !signedUrl || resignedPaths.current.has(src)) {
      if (signedUrl) setFailedSignedUrl(signedUrl)
      return
    }
    resignedPaths.current.add(src)
    setFailedSignedUrl(signedUrl)
    void mutate()
      .then((freshUrl) => {
        if (freshUrl && freshUrl !== signedUrl) setFailedSignedUrl(null)
      })
      .catch(() => undefined)
  }

  const publicSrc = locked ? previewUrl || '/placeholder.svg' : src || '/placeholder.svg'
  const displaySrc = isProtectedPrivatePath
    ? signedUrl && signedUrl !== failedSignedUrl
      ? signedUrl
      : null
    : publicSrc === failedPublicSrc
      ? null
      : publicSrc
  const privateImageUnavailable =
    (isProtectedPrivatePath &&
      (!propertyId || Boolean(signedUrlError || failedSignedUrl)) &&
      !displaySrc) ||
    (!isProtectedPrivatePath && publicSrc === failedPublicSrc)
  const isResolvingPrivateImage =
    isProtectedPrivatePath && Boolean(propertyId) && !displaySrc && !signedUrlError
// Private originals are keyed by storage path, not the signed URL, so the
  // periodic token refresh swaps the image in place without a spinner.
  const loadKey = displaySrc ? (isProtectedPrivatePath ? `private:${src}` : displaySrc) : null
  const isLoaded = loadKey !== null && (loadedKey === loadKey || loadedImageKeys.has(loadKey))

  const markLoaded = () => {
    if (!loadKey) return
    loadedImageKeys.add(loadKey)
    setLoadedKey(loadKey)
  }

  // Images served from cache (or that finished before hydration) can complete
  // without React ever seeing onLoad, so check the element directly.
  const checkAlreadyLoaded = (img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth > 0 && !isLoaded) markLoaded()
  }

  const isLoading =
    !privateImageUnavailable &&
    ((displaySrc !== null && !isLoaded) || (isResolvingPrivateImage && shouldLoadSignedUrl))
  const dark = tone === 'dark'
  return (
    <div
      ref={containerRef}
      aria-busy={isLoading || undefined}
      className={cn('relative overflow-hidden', dark ? 'bg-white/5' : 'bg-muted', className)}
    >
      {displaySrc ? (
        <img
        ref={checkAlreadyLoaded}
          src={displaySrc}
          onLoad={markLoaded}
          onError={handleImageError}
          alt={locked ? 'Protected property photo — sign in to view' : alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          draggable={false}
          className={cn(
            'size-full select-none transition-opacity duration-200',
            fit === 'contain' ? 'object-contain' : 'object-cover',
            locked && 'scale-105 blur-xl brightness-95',
            isLoaded ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : (
        privateImageUnavailable && (
          <div
            role="img"
            aria-label="Photo unavailable"
            className={cn(
              'flex size-full items-center justify-center',
              dark ? 'text-white/60' : 'text-muted-foreground',
            )}
          >
            {compact ? (
              <ImageOff aria-hidden="true" className="size-4" />
            ) : (
              <span className="flex flex-col items-center gap-2 text-sm">
                <ImageOff aria-hidden="true" className="size-6" />
                Photo unavailable
              </span>
           )}
          </div>
        )
      )}

      {isLoading && !locked && (
        <div
          role={compact ? undefined : 'status'}
          className={cn(
            'pointer-events-none absolute inset-0 flex items-center justify-center',
            dark ? 'bg-white/5' : 'bg-muted',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'animate-spin rounded-full border-2 border-t-transparent',
              compact ? 'size-4' : 'size-6',
              dark ? 'border-white/60' : 'border-muted-foreground/50',
            )}
          />
          {!compact && <span className="sr-only">Loading photo</span>}
        </div>
      )}
      {locked && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/10 p-4 text-center text-foreground backdrop-blur-md">
          <span className="flex size-10 items-center justify-center rounded-full bg-white/70 text-foreground shadow-sm backdrop-blur-sm dark:bg-black/50 dark:text-white">
            <Lock className={cn(compact ? 'size-4' : 'size-5')} />
          </span>
          {!compact && (
            <>
              <p className="max-w-[16rem] text-sm font-medium text-balance">
                Protected photo — register or log in to unlock the full gallery.
              </p>
              <Button size="sm" variant="secondary" asChild className="mt-1">
                <Link href="/register">Unlock Photos</Link>
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
