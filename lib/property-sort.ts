import type { Property, PropertyStatus } from '@/lib/types'

const NEW_LISTING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

// A listing is "new" when its publication/creation time is within the last 7 days.
// Safe against missing/invalid timestamps and future-dated values.
export function isNewListing(timestamp: string | null | undefined, now: number): boolean {
  if (!timestamp) return false
  const published = new Date(timestamp).getTime()
  if (Number.isNaN(published)) return false
  if (published > now) return false
  return now - published < NEW_LISTING_WINDOW_MS
}

type SortableProperty = Pick<Property, 'status' | 'createdAt'> & Partial<Pick<Property, 'publicationStatus'>>

/** Same rule the "New Listing" badge uses: a published, Active listing created in the last 7 days. */
export function isNewActiveListing(property: SortableProperty, now: number | null): boolean {
  return (
    now !== null &&
    property.publicationStatus !== 'draft' &&
    property.status === 'available' &&
    isNewListing(property.createdAt, now)
  )
}

const STATUS_RANK: Record<PropertyStatus, number> = {
   available: 1,
  'under-contract': 2,
  sold: 3,
  archived: 4,
}
const NEW_LISTING_RANK = 0
const UNKNOWN_RANK = 5

function rankOf(property: SortableProperty, now: number | null): number {
  if (isNewActiveListing(property, now)) return NEW_LISTING_RANK
  return STATUS_RANK[property.status] ?? UNKNOWN_RANK
}

export function compareByStatus(a: SortableProperty, b: SortableProperty, now: number | null): number {
  return rankOf(a, now) - rankOf(b, now)
}

/**
 * Orders properties New Listing → Active → Pending → Sold (archived last).
 * `now` is null until the client clock is known; New Listings then sort as Active.
 * `tieBreaker` orders properties within the same group; without one, the incoming
 * order is kept (Array.prototype.sort is stable), so callers' existing ordering survives.
 */
export function sortByStatus<T extends SortableProperty>(
  list: readonly T[],
  { now, tieBreaker }: { now: number | null; tieBreaker?: (a: T, b: T) => number },
): T[] {
  return [...list].sort((a, b) => compareByStatus(a, b, now) || (tieBreaker ? tieBreaker(a, b) : 0))
}
