import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isOptimizedVariant, optimizedPath, type ImageVariant } from '@/lib/property-images'

const PRIVATE_BUCKET = 'property-images-private'
const SIGNED_URL_TTL_SECONDS = 600 // 10 minutes

/** Signs the stored optimized copy of an owned original (a plain object, no
 *  Image Transformation). A photo without a copy yet falls back to signing
 *  the original, so the gallery keeps working before the backfill runs. */
async function signVariant(
  supabase: SupabaseClient,
  originalPath: string,
  variant: ImageVariant,
): Promise<string | null> {
  const bucket = supabase.storage.from(PRIVATE_BUCKET)
  const copy = variant === 'full' ? null : optimizedPath(originalPath, variant)
  if (copy) {
    const { data } = await bucket.createSignedUrl(copy, SIGNED_URL_TTL_SECONDS)
    if (data?.signedUrl) return data.signedUrl
  }
  const { data } = await bucket.createSignedUrl(originalPath, SIGNED_URL_TTL_SECONDS)
  return data?.signedUrl ?? null
}

/**
 * GET /api/property-images/signed-url?propertyId=...&path=...[&variant=thumb|display]
 *
 * `variant` selects the stored 320px/1280px WebP copy of the original;
 * omitting it signs the untouched original.
 *
 * Returns a short-lived signed URL for a protected original stored in the
 * PRIVATE bucket. Security:
 *  1. Requires an authenticated Supabase session (401 otherwise).
 *  2. Verifies the requested object PATH actually belongs to the property's
 *     private record (403 otherwise) — the browser cannot sign an arbitrary
 *     path.
 *  3. Signs against the private bucket under the caller's session (RLS), never
 *     a service-role key, and never getPublicUrl().
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const propertyId = searchParams.get('propertyId')
  const path = searchParams.get('path')

  if (!propertyId || !path) {
    return NextResponse.json({ error: 'Missing propertyId or path' }, { status: 400 })
  }

  const supabase = await createClient()

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser()
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Confirm the requested path is a protected photo of THIS property. RLS on
  // property_private already restricts this read to authorized sessions.
  const { data: row, error: rowError } = await supabase
    .from('property_private')
    .select('photos')
    .eq('id', propertyId)
    .maybeSingle()

  if (rowError || !row) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const photos = Array.isArray(row.photos) ? (row.photos as Array<Record<string, unknown>>) : []
  const owns = photos.some(
    (p) => p?.protected === true && typeof p?.url === 'string' && p.url === path,
  )
  if (!owns) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const variant = searchParams.get('variant')
  const signedUrl = await signVariant(supabase, path, isOptimizedVariant(variant) ? variant : 'full')

  if (!signedUrl) {
    return NextResponse.json({ error: 'Could not sign URL' }, { status: 500 })
  }

  return NextResponse.json({ url: signedUrl }, { headers: { 'Cache-Control': 'no-store' } })
}

const MAX_BATCH_ITEMS = 40

type BatchItem = { path: string; variant: 'full' | 'thumb' | 'display' }

function parseBatchItems(value: unknown): BatchItem[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BATCH_ITEMS) return null
  const items: BatchItem[] = []
  for (const raw of value) {
    const path = (raw as { path?: unknown })?.path
    const variant = (raw as { variant?: unknown })?.variant ?? 'full'
    if (typeof path !== 'string' || path.length === 0 || path.length > 512) return null
    if (variant !== 'full' && !isOptimizedVariant(variant)) return null
    items.push({ path, variant: variant as BatchItem['variant'] })
  }
  return items
}

/**
 * POST /api/property-images/signed-url
 * Body: { propertyId, items: [{ path, variant? }] }
 *
 * Signs every photo a gallery view needs in one round trip: one session check
 * and one ownership lookup, instead of repeating both per photo. Same security
 * rules as GET — each path must be a protected photo of this property.
 * Returns `{ urls: { "<variant>:<path>": signedUrl | null } }`.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    propertyId?: unknown
    items?: unknown
  } | null
  const propertyId = typeof body?.propertyId === 'string' ? body.propertyId : null
  const items = parseBatchItems(body?.items)
  if (!propertyId || !items) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser()
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: row, error: rowError } = await supabase
    .from('property_private')
    .select('photos')
    .eq('id', propertyId)
    .maybeSingle()
  if (rowError || !row) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const photos = Array.isArray(row.photos) ? (row.photos as Array<Record<string, unknown>>) : []
  const ownedPaths = new Set(
    photos
      .filter((p) => p?.protected === true && typeof p?.url === 'string')
      .map((p) => p.url as string),
  )

  
  const entries = await Promise.all(
    items.map(async ({ path, variant }) => {
      const key = `${variant}:${path}`
      if (!ownedPaths.has(path)) return [key, null] as const
     return [key, await signVariant(supabase, path, variant)] as const
    }),
  )

  return NextResponse.json(
    { urls: Object.fromEntries(entries) },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
