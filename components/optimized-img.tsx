'use client'

import { useState, type ImgHTMLAttributes } from 'react'
import { publicImageVariantUrl, type OptimizedVariant } from '@/lib/property-images'

/** Plain `<img>` that loads the stored WebP copy of a public Supabase photo and
 *  falls back to the original if that copy is missing. Non-Supabase sources
 *  (placeholders, `/public` files, data URLs) are rendered unchanged. */
export function OptimizedImg({
  src,
  variant,
  alt,
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { src: string; variant: OptimizedVariant }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const optimized = publicImageVariantUrl(src, variant)
  const activeSrc = optimized !== src && failedSrc !== src ? optimized : src

  return (
    <img
      {...props}
      src={activeSrc}
      alt={alt}
      decoding="async"
      onError={(event) => {
        if (activeSrc !== src) setFailedSrc(src)
        props.onError?.(event)
      }}
    />
  )
}