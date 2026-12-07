import { randomUUID } from 'node:crypto'
import { Redis } from '@upstash/redis'

/**
 * Temporary, server-side storage for an offer that has been filled in but not
 * yet signed.
 *
 * Nothing is written to the `offers` or `agreements` tables until the investor
 * signs. Until then the validated form data lives here, keyed by an
 * unguessable id and bound to the signed-in user. Drafts expire on their own,
 * so an abandoned offer never leaves any database rows behind.
 *
 * The draft id doubles as the agreement id once the offer is signed, which makes
 * signing idempotent: a replayed request can never create a second offer.
 */

const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN
const redis = url && token ? new Redis({ url, token }) : null

export const OFFER_DRAFT_TTL_SECONDS = 60 * 60 * 2
const LOCK_TTL_SECONDS = 120

export type OfferDraft = {
  id: string
  userId: string
  createdAt: string
  /** Drafts created before the Assignment Agreement rollout have no version and use the legacy Purchase Agreement. */
  agreementVersion?: string
  offer: {
    propertyId: string
    name: string
    company: string
    email: string
    phone: string
    amount: number
    notes: string
    purchaseMethod: string
    purchaseMethodOther: string | null
    specialTerms: string | null
  }
  contractData: Record<string, string>
}

const draftKey = (id: string) => `offer-draft:${id}`
const lockKey = (id: string) => `offer-draft-lock:${id}`

export function offerDraftsAvailable(): boolean {
  return redis !== null
}

export async function createOfferDraft(input: Omit<OfferDraft, 'id' | 'createdAt'>): Promise<OfferDraft> {
  if (!redis) throw new Error('Draft storage is not configured.')
  const draft: OfferDraft = { ...input, id: randomUUID(), createdAt: new Date().toISOString() }
  await redis.set(draftKey(draft.id), draft, { ex: OFFER_DRAFT_TTL_SECONDS })
  return draft
}

/** Returns the draft only if it exists and belongs to `userId`. */
export async function getOfferDraft(id: string, userId: string): Promise<OfferDraft | null> {
  if (!redis) return null
  const draft = await redis.get<OfferDraft>(draftKey(id))
  if (!draft || draft.userId !== userId) return null
  return draft
}

/** Prevents two concurrent signing requests for the same draft. */
export async function acquireOfferDraftLock(id: string): Promise<boolean> {
  if (!redis) return false
  const result = await redis.set(lockKey(id), '1', { nx: true, ex: LOCK_TTL_SECONDS })
  return result === 'OK'
}

export async function releaseOfferDraftLock(id: string): Promise<void> {
  if (!redis) return
  await redis.del(lockKey(id)).catch(() => undefined)
}

export async function deleteOfferDraft(id: string): Promise<void> {
  if (!redis) return
  await redis.del(draftKey(id), lockKey(id)).catch(() => undefined)
}