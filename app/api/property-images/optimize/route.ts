import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { requireAdmin } from '@/lib/admin-guard'
import {
  OPTIMIZED_VARIANTS,
  OPTIMIZED_WIDTHS,
  PREVIEW_BUCKET,
  PRIVATE_BUCKET,
  optimizedPath,
} from '@/lib/property-images'

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024
const WEBP_QUALITY = { thumb: 70, display: 80 } as const
const PROPERTY_ID_RE = /^[A-Za-z0-9_-]{1,100}$/

/**
 * POST /api/property-images/optimize
 * Body: { propertyId, bucket, path }
 *
 * Generates the stored 320px and 1280px WebP copies for an original the admin
 * just uploaded, so browsing never needs Supabase Image Transformations.
 * Runs server-side with sharp so large uploads are decoded once, off the
 * admin's browser. Copies are written to the SAME bucket as the original
 * (locked photos stay private) using the admin's own session, so existing
 * Storage RLS still applies. The original is only read, never modified.
 */
export async function POST(request: Request) {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  const body = (await request.json().catch(() => null)) as {
    propertyId?: unknown
    bucket?: unknown
    path?: unknown
  } | null
  const propertyId = typeof body?.propertyId === 'string' ? body.propertyId : ''
  const bucket = body?.bucket
  const path = typeof body?.path === 'string' ? body.path : ''

  if (
    !PROPERTY_ID_RE.test(propertyId) ||
    (bucket !== PRIVATE_BUCKET && bucket !== PREVIEW_BUCKET) ||
    !path.startsWith(`properties/${propertyId}/`) ||
    !optimizedPath(path, 'thumb')
  ) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const storage = guard.ctx.supabase.storage.from(bucket)
  const { data: blob, error: downloadError } = await storage.download(path)
  if (downloadError || !blob) {
    return NextResponse.json({ error: 'Original not found' }, { status: 404 })
  }
  if (blob.size > MAX_ORIGINAL_BYTES) {
    return NextResponse.json({ error: 'Original is too large to optimize' }, { status: 413 })
  }

  let outputs: { path: string; bytes: Buffer }[]
  try {
    // `.rotate()` with no angle applies the EXIF orientation, so portrait
    // phone photos keep their orientation once the metadata is stripped.
    const source = sharp(Buffer.from(await blob.arrayBuffer()), { failOn: 'none' }).rotate()
    outputs = await Promise.all(
      OPTIMIZED_VARIANTS.map(async (variant) => ({
        path: optimizedPath(path, variant) as string,
        bytes: await source
          .clone()
          .resize({ width: OPTIMIZED_WIDTHS[variant], withoutEnlargement: true })
          .webp({ quality: WEBP_QUALITY[variant] })
          .toBuffer(),
      })),
    )
  } catch {
    return NextResponse.json({ error: 'Unsupported or corrupt image' }, { status: 422 })
  }

  const written: string[] = []
  for (const output of outputs) {
    const { error } = await storage.upload(output.path, output.bytes, {
      contentType: 'image/webp',
      cacheControl: '31536000',
      upsert: true,
    })
    if (error) {
      // Never leave half a set behind; the gallery falls back to the original.
      if (written.length > 0) await storage.remove(written)
      return NextResponse.json({ error: 'Could not store optimized copies' }, { status: 500 })
    }
    written.push(output.path)
  }

  return NextResponse.json({ ok: true, paths: written })
}