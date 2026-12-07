'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { mutate as globalMutate } from 'swr'
import { createClient } from '@/lib/supabase/client'
import { getClientAuthCallbackUrl } from '@/lib/site'
import { clearProtectedPhotoCache } from '@/lib/photo-cache'
import { preparePhotosForSave, type PhotoUploadStatus } from '@/lib/property-images'
import { parsePurchaseMethod, parseRehabLevel } from '@/lib/rehab'
import type {
  AuditLog,
  Inquiry,
  InquiryReply,
  Offer,
  Property,
  ShowingRequest,
  Testimonial,
  User,
} from './types'

interface AuthResult {
  ok: boolean
  error?: string
  /** True when sign-up succeeded but the email must be confirmed before login. */
  needsConfirmation?: boolean
  /** True when the email/phone likely belongs to an existing account, so the UI
   *  should steer the user to sign in or reset rather than create a duplicate. */
  existingAccount?: boolean
  /** Role of the signed-in user, when a session became active. */
  role?: User['role']
}

/** How the editor was opened. `original` is the record the edit started from:
 *  its id is the row to update and its photos are the lock-change baseline. */
export type SavePropertyOptions =
  | { mode: 'create' }
  | { mode: 'edit'; original: Property }

interface StoreContextValue {
  ready: boolean
  currentUser: User | null
  properties: Property[]
  users: User[]
  offers: Offer[]
  // Public per-property offer counts (property_id -> count). Available to every
  // visitor, unlike `offers`, which RLS restricts to admins. Used to rank hot deals.
  offerCounts: Record<string, number>
  showings: ShowingRequest[]
  inquiries: Inquiry[]
  testimonials: Testimonial[]
  // Admin-only, append-only audit trail. Empty for non-admins (RLS restricts reads).
  auditLogs: AuditLog[]
  // Property ids the signed-in user has bookmarked. Loaded from `saved_properties`
  // (RLS scopes it to the owner); empty for signed-out visitors.
  savedPropertyIds: string[]
  // auth
  register: (
    input: Omit<User, 'id' | 'role' | 'createdAt'>,
  ) => Promise<AuthResult>
  login: (email: string, password: string) => Promise<AuthResult>
  loginWithGoogle: () => Promise<AuthResult>
  sendPhoneOtp: (
    phone: string,
    meta?: { name?: string; company?: string },
  ) => Promise<AuthResult>
  verifyPhoneOtp: (phone: string, token: string) => Promise<AuthResult>
  logout: () => Promise<void>
  // Re-sync the signed-in user's profile + scoped data (e.g. after an admin
  // mutates accounts through the privileged API). Resolves when state is fresh.
  refresh: () => Promise<void>
  // investor actions
  // Validates the offer and returns a short-lived draft id. The offer itself is
  // only created when the investor signs the agreement.
  submitOffer: (
    input: Omit<Offer, 'id' | 'status' | 'createdAt' | 'notes'> & {
  earnestMoney: number
  closingDate: string
  },
  ) => Promise<{ ok: boolean; error?: string; draftId?: string }>
  // Re-read the signed-in user's offers and the public offer counts, e.g. right
  // after an offer is created by signing.
  reloadOffers: () => Promise<void>
  submitShowing: (
    input: Omit<ShowingRequest, 'id' | 'status' | 'createdAt' | 'preferredTime' | 'preferredAt'> & {
      /** "YYYY-MM-DD", interpreted as a Detroit calendar date. */
      preferredDate: string
      /** "HH:mm" slot, interpreted as Detroit wall-clock time. */
      preferredSlot: string
    },
  ) => Promise<{ ok: boolean; error?: string }>
  submitInquiry: (
    input: Omit<Inquiry, 'id' | 'status' | 'createdAt' | 'replies' | 'readAt' | 'archived'>,
  ) => Promise<{ ok: boolean; error?: string }>
  incrementViews: (propertyId: string) => Promise<void>
  /** Toggle a bookmark for the signed-in user. Optimistic: flips local state
   *  immediately and rolls back if the database write fails. Returns
   *  `needsAuth` for signed-out visitors so the UI can prompt a login. */
  toggleSaveProperty: (
    propertyId: string,
  ) => Promise<{ ok: boolean; needsAuth?: boolean; error?: string }>
  // admin actions
  saveProperty: (
    property: Property,
    options: SavePropertyOptions,
    onPhotoStatus?: (photo: Property['photos'][number], status: PhotoUploadStatus, error?: string) => void,
  ) => Promise<void>
  deleteProperty: (propertyId: string) => Promise<void>
  updateOfferStatus: (id: string, status: Offer['status']) => Promise<void>
  updateShowingStatus: (id: string, status: ShowingRequest['status']) => Promise<void>
  deleteOffer: (id: string) => Promise<{ ok: boolean; error?: string }>
  /** Removes an offer from local state only (it was already deleted server-side). */
  forgetOffer: (id: string) => void
  deleteShowing: (id: string) => Promise<{ ok: boolean; error?: string }>
  updateInquiryStatus: (id: string, status: Inquiry['status']) => Promise<void>
  /** Marks a conversation as read (no-op if already read). */
  markInquiryRead: (id: string) => Promise<void>
  setInquiryRead: (id: string, read: boolean) => Promise<{ ok: boolean; error?: string }>
  archiveInquiry: (id: string, archived: boolean) => Promise<void>
  replyToInquiry: (id: string, body: string) => Promise<void>
  /** Admin-only: emails the lead directly and marks the inquiry responded. */
  sendAdminReply: (id: string, body: string) => Promise<{ ok: boolean; error?: string }>
  /** Admin-only: permanently deletes an inquiry. */
  deleteInquiry: (id: string) => Promise<{ ok: boolean; error?: string }>
  /** Ensure a message thread exists for a lead (offer/showing contact). Reuses
   *  an existing inquiry from the same email or creates one, and returns its id
   *  so the admin can jump straight into composing a reply. */
  startConversation: (lead: {
    name: string
    company?: string
    email: string
    phone?: string
    propertyId?: string | null
    message: string
  }) => Promise<string | null>
  addTestimonial: (input: Omit<Testimonial, 'id' | 'createdAt'>) => Promise<void>
  deleteTestimonial: (id: string) => Promise<void>
  /** Persist that the signed-in admin finished (or permanently dismissed) the
   *  onboarding tour. Optimistically updates `currentUser` and writes
   *  `admin_tour_completed_at` to their own profile row (allowed by the
   *  `profiles_update_own` RLS policy). No-op for non-admins. */
  completeAdminTour: () => Promise<void>
}

const StoreContext = createContext<StoreContextValue | null>(null)

/* ---------- row -> app mappers (snake_case DB -> camelCase types) ---------- */

function publicRehabLevel(value: unknown) {
  if (value === 'light' || value === 'medium' || value === 'large') return value
  if (Number(value) === 1) return 'light'
  if (Number(value) === 2) return 'medium'
  if (Number(value) === 3) return 'large'
  return null
}

function mapProperty(r: any): Property {
  return {
    id: r.id,
    address: r.address,
    neighborhood: r.neighborhood,
    city: r.city,
    state: r.state,
    zip: r.zip,
    price: Number(r.price),
    arv: Number(r.arv),
    rehabLevel: publicRehabLevel(r.rehab_level ?? r.estimated_rehab),
    type: r.type,
    status: r.status === 'draft' ? 'available' : r.status,
    publicationStatus: r.publication_status === 'draft' ? 'draft' : 'published',
    beds: Number(r.beds),
    baths: Number(r.baths),
    sqft: Number(r.sqft),
    yearBuilt: Number(r.year_built),
    lotSize: r.lot_size,
    description: r.description,
    highlights: r.highlights ?? [],
    photos: r.photos ?? [],
    showingInfo: r.showing_info,
    offerDeadline: r.offer_deadline ?? null,
    createdAt: r.created_at,
    views: Number(r.views),
    featured: Boolean(r.featured),
    addressLocked: Boolean(r.address_locked),
    priceLocked: Boolean(r.price_locked),
    financialsLocked: Boolean(r.financials_locked),
  }
}

function mapOffer(r: any): Offer {
  return {
    id: r.id,
    propertyId: r.property_id,
    userId: r.user_id,
    name: r.name,
    company: r.company,
    email: r.email,
    phone: r.phone,
    amount: Number(r.amount),
    notes: r.notes,
    purchaseMethod: parsePurchaseMethod(r.purchase_method),
    purchaseMethodOther: r.purchase_method_other ?? null,
    specialTerms: r.special_terms ?? null,
    status: r.status,
    createdAt: r.created_at,
  }
}

function mapShowing(r: any): ShowingRequest {
  return {
    id: r.id,
    propertyId: r.property_id,
    userId: r.user_id,
    name: r.name,
    company: r.company,
    email: r.email,
    phone: r.phone,
    preferredTime: r.preferred_time ?? '',
    preferredAt: r.preferred_at ?? null,
    message: r.message,
    status: r.status,
    createdAt: r.created_at,
  }
}

function mapInquiry(r: any): Inquiry {
  return {
    id: r.id,
    propertyId: r.property_id,
    name: r.name,
    company: r.company,
    email: r.email,
    phone: r.phone,
    message: r.message,
    status: r.status,
    replies: Array.isArray(r.replies) ? r.replies : [],
    createdAt: r.created_at,
    readAt: r.read_at ?? null,
  archived: Boolean(r.archived),
  }
}

function mapAuditLog(r: any): AuditLog {
  return {
    id: String(r.id),
    actorId: r.actor_id ?? null,
    actorRole: r.actor_role ?? null,
    action: r.action,
    tableName: r.table_name,
    recordId: r.record_id ?? null,
    status: r.status ?? null,
    createdAt: r.created_at,
  }
}

function mapTestimonial(r: any): Testimonial {
  return {
    id: r.id,
    name: r.name,
    role: r.role,
    quote: r.quote,
    rating: Number(r.rating),
    createdAt: r.created_at,
  }
}

function mapProfile(r: any): User {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    company: r.company,
    role: r.role,
    createdAt: r.created_at,
    adminTourCompletedAt: r.admin_tour_completed_at ?? null,
  }
}

/** Strip the FULL-resolution URL from protected photos so the world-readable
 *  `properties` table never leaks premium interior imagery. The safe low-res
 *  `previewUrl`, `alt`, and `protected` flag stay so the locked gallery can
 *  render a real blurred preview (never the original) in the correct slot. */
function maskPublicProperty(property: Property): Property {
  return {
    ...property,
    address: property.addressLocked ? 'Location protected' : property.address,
    price: property.priceLocked ? 0 : property.price,
  }
}

function redactPhotos(photos: Property['photos']) {
  return (photos ?? []).map((ph, index) => {
    if (index === 0) {
      // The first photo is always the public cover. Legacy locked covers use
      // their safe preview rather than exposing the private original path.
  return ph.protected
    ? { url: ph.previewUrl ?? '', alt: ph.alt, protected: false, previewUrl: null }
    : { url: ph.url, alt: ph.alt, protected: false, previewUrl: null }
    }
    return ph.protected
      ? { url: '', alt: ph.alt, protected: true, previewUrl: ph.previewUrl ?? null }
      : ph
  })
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Property -> public `properties` column shape. Premium fields (ARV, rehab,
 *  showing info, protected photo URLs) are redacted here; they live only in the
 *  RLS-protected `property_private` table written via propertyToPrivateRow. */
function propertyToRow(p: Property) {
  return {
    id: p.id,
    address: p.address,
    neighborhood: p.neighborhood,
    city: p.city,
    state: p.state,
    zip: p.zip,
    price: p.price,
    arv: p.arv,
    estimated_rehab: p.rehabLevel === 'light' ? 1 : p.rehabLevel === 'medium' ? 2 : p.rehabLevel === 'large' ? 3 : 0,
    type: p.type,
    status: p.status,
    publication_status: p.publicationStatus,
    beds: p.beds,
    baths: p.baths,
    sqft: p.sqft,
    year_built: p.yearBuilt,
    lot_size: p.lotSize,
    description: p.description,
    highlights: p.highlights,
    photos: redactPhotos(p.photos),
    showing_info: '',
    offer_deadline: p.offerDeadline || null,
    featured: p.featured,
    address_locked: p.addressLocked,
    price_locked: p.priceLocked,
    financials_locked: p.financialsLocked,
  }
}

/** Property -> private `property_private` column shape (registered investors
 *  only, admin-write). Holds the real premium values. */
function propertyToPrivateRow(p: Property) {
  return {
    id: p.id,
    arv: p.arv,
    // The legacy numeric estimated_rehab column is intentionally not written:
    // upsert leaves existing values untouched and new rows take its default.
    rehab_level: p.rehabLevel,
    showing_info: p.showingInfo,
    photos: (p.photos ?? []).map((photo) => ({
      url: photo.url,
      alt: photo.alt,
      protected: photo.protected,
      previewUrl: photo.previewUrl ?? null,
    })),
  }
}

/** Overlay premium fields from `property_private` rows onto the redacted public
 *  properties. Used for any signed-in user, whose RLS grants private reads. */
function mergePrivate(properties: Property[], privateRows: any[]): Property[] {
  const byId = new Map(privateRows.map((r) => [r.id, r]))
  return properties.map((p) => {
    const pr = byId.get(p.id)
    if (!pr) return p
    return {
      ...p,
      arv: Number(pr.arv),
      rehabLevel: parseRehabLevel(pr.rehab_level),
      showingInfo: pr.showing_info ?? '',
      photos: Array.isArray(pr.photos) && pr.photos.length ? pr.photos : p.photos,
    }
  })
}

/** Best-effort lead notification. Posts to the server route, which emails the
 *  team when an email provider is configured and otherwise no-ops. Never blocks
 *  or throws, so a submission always succeeds regardless of email delivery. */
/** POST a lead submission to its rate-limited, server-validated route. Returns
 *  a normalized result so forms can surface throttling / validation errors. */
async function postLead(
  path: string,
  input: unknown,
): Promise<{ ok: boolean; error?: string; draftId?: string }> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null
      return { ok: false, error: data?.error || 'Something went wrong. Please try again.' }
    }
    const data = (await res.json().catch(() => null)) as { draftId?: string } | null
    return { ok: true, draftId: data?.draftId }
  } catch {
    return { ok: false, error: 'Network error. Please try again.' }
  }
}

/** Trigger a reply-notification email. The server authenticates the session and
 *  derives the recipient from the inquiry record itself, so no recipient,
 *  subject, or body is trusted from the client. Best-effort; never throws. */
function notifyReply(inquiryId: string) {
  void fetch('/api/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'reply', inquiryId }),
  }).catch(() => {})
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const supabase = useMemo(() => createClient(), [])
  const [ready, setReady] = useState(false)
  const [currentUser, setCurrentUser] = useState<User | null>(null)
  const [properties, setProperties] = useState<Property[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [offers, setOffers] = useState<Offer[]>([])
  const [offerCounts, setOfferCounts] = useState<Record<string, number>>({})
  const [showings, setShowings] = useState<ShowingRequest[]>([])
  const [inquiries, setInquiries] = useState<Inquiry[]>([])
  const [testimonials, setTestimonials] = useState<Testimonial[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([])
  const [savedPropertyIds, setSavedPropertyIds] = useState<string[]>([])
  // Latest `property_private` rows for the signed-in session (null when signed
  // out). loadPublic and loadScopedData run concurrently on init; without this,
  // a late-arriving redacted public payload overwrote the merged private photo
  // paths with `url: ''`, leaving protected gallery slots on the placeholder.
  const privateRowsRef = useRef<any[] | null>(null)

  // Load the public data anyone may read (RLS: select using true).
  const loadPublic = useCallback(async () => {
    const [props, tests, counts] = await Promise.all([
      supabase
        .from('properties')
        .select('*')
        .eq('publication_status', 'published')
        .order('created_at', { ascending: false }),
      supabase.from('testimonials').select('*').order('created_at', { ascending: false }),
      supabase.from('property_offer_counts').select('property_id, offer_count'),
    ])
    if (props.data) {
      const mapped = props.data.map(mapProperty)
      const privateRows = privateRowsRef.current
      const merged = privateRows ? mergePrivate(mapped, privateRows) : mapped
      setProperties(currentUser ? merged : merged.map(maskPublicProperty))
    }
    if (tests.data) setTestimonials(tests.data.map(mapTestimonial))
    if (counts.data) {
      setOfferCounts(
        Object.fromEntries(
          counts.data
            .filter((r) => r.property_id != null)
            .map((r) => [String(r.property_id), Number(r.offer_count) || 0]),
        ),
      )
    }
  }, [supabase, currentUser])

  // Load the collections a signed-in user is allowed to see. Admins get every
  // offer, showing, inquiry and profile (RLS: is_admin()). A signed-in investor
  // gets only their own inquiries (RLS: email matches their JWT), so they can
  // read and continue admin reply threads from their account. Signed-out users
  // get nothing.
  const loadScopedData = useCallback(
    async (profile: User | null) => {
      if (!profile) {
        privateRowsRef.current = null
        setOffers([])
        setShowings([])
        setInquiries([])
        setUsers([])
        setSavedPropertyIds([])
        return
      }
      // Bookmarks for the signed-in user. RLS scopes `saved_properties` to the
      // owner, so this only ever returns the caller's own rows.
      void supabase
        .from('saved_properties')
        .select('property_id')
        .then(({ data }) => {
          if (data) setSavedPropertyIds(data.map((r) => String(r.property_id)))
        })
      // Any signed-in user may read premium property data (RLS on
      // property_private). Re-fetch both tables and merge so the premium fields
      // appear regardless of whether loadPublic has finished first.
      const propertyQuery = profile.role === 'admin'
        ? supabase.from('properties').select('*').order('created_at', { ascending: false })
        : supabase
            .from('properties')
            .select('*')
            .eq('publication_status', 'published')
            .order('created_at', { ascending: false })
      const [pub, priv] = await Promise.all([
        propertyQuery,
        supabase.from('property_private').select('*'),
      ])
      if (priv.data) privateRowsRef.current = priv.data
      if (pub.data) {
        setProperties(mergePrivate(pub.data.map(mapProperty), privateRowsRef.current ?? []))
      }
      if (profile.role !== 'admin') {
        setShowings([])
        setUsers([])
        // Investors may read their OWN offers (RLS policy offers_select_own)
        // plus their own inquiries. Both reads are scoped server-side, so this
        // can only ever return the caller's rows — never another investor's.
        const [off, inq] = await Promise.all([
          supabase.from('offers').select('*').order('created_at', { ascending: false }),
          supabase.from('inquiries').select('*').order('created_at', { ascending: false }),
        ])
        setOffers(off.data ? off.data.map(mapOffer) : [])
        if (inq.data) setInquiries(inq.data.map(mapInquiry))
        return
      }
      // Unsigned offers (awaiting the Purchase and Sale Agreement signature) are
      // not submitted yet, so they never reach admin lists, counts, trends or
      // notifications. They stay in the table so the investor can resume.
      const [off, sh, inq, prof, audit] = await Promise.all([
        supabase
          .from('offers')
          .select('*')
          .neq('status', 'pending_signature')
          .order('created_at', { ascending: false }),
        supabase.from('showings').select('*').order('created_at', { ascending: false }),
        supabase.from('inquiries').select('*').order('created_at', { ascending: false }),
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase
          .from('audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200),
      ])
      if (off.data) setOffers(off.data.map(mapOffer))
      if (sh.data) setShowings(sh.data.map(mapShowing))
      if (inq.data) setInquiries(inq.data.map(mapInquiry))
      if (prof.data) setUsers(prof.data.map(mapProfile))
      if (audit.data) setAuditLogs(audit.data.map(mapAuditLog))
    },
    [supabase],
  )

  const sessionUserId = useRef<string | null | undefined>(undefined)

  // Resolve the signed-in user's profile, then load the data they can see.
  const syncSession = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser()

    const userId = user?.id ?? null
    if (sessionUserId.current !== undefined && sessionUserId.current !== userId) {
      clearProtectedPhotoCache()
    }
    sessionUserId.current = userId

    let profile: User | null = null
    if (user) {
      const { data } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle()
      if (data) profile = mapProfile(data)
    }
    setCurrentUser(profile)
    await loadScopedData(profile)
    return profile
  }, [supabase, loadScopedData])

  const didInit = useRef(false)
  useEffect(() => {
    if (didInit.current) return
    didInit.current = true
    ;(async () => {
      await Promise.all([loadPublic(), syncSession()])
      setReady(true)
    })()

    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      void syncSession()
    })
    return () => sub.subscription.unsubscribe()
  }, [supabase, loadPublic, syncSession])

  /* -------------------------------- auth -------------------------------- */

  const register = useCallback<StoreContextValue['register']>(
    async (input) => {
      const email = input.email.trim().toLowerCase()
      const { data, error } = await supabase.auth.signUp({
        email,
        password: input.password ?? '',
        options: {
          emailRedirectTo: getClientAuthCallbackUrl(),
          data: {
            name: input.name,
            phone: input.phone,
            company: input.company ?? '',
          },
        },
      })
      if (error) return { ok: false, error: error.message }
      // A session means the account is brand new and already active.
      if (data.user && data.session) {
        await syncSession()
        return { ok: true }
      }
      // Enumeration-safe duplicate detection: with email confirmation on,
      // Supabase returns a user with an EMPTY identities array (and no error)
      // when the email already belongs to an account, instead of leaking that
      // it exists. A genuinely new signup has exactly one identity. We only
      // reveal this to the person who just submitted the form, never via an API.
      if (data.user && (data.user.identities?.length ?? 0) === 0) {
        return { ok: false, existingAccount: true }
      }
      // New user, email confirmation required before a session exists.
      if (data.user && !data.session) {
        return { ok: true, needsConfirmation: true }
      }
      await syncSession()
      return { ok: true }
    },
    [supabase, syncSession],
  )

  const login = useCallback<StoreContextValue['login']>(
    async (email, password) => {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      })
      if (error) {
        // Genericize the credential signal, but surface actionable states.
        const msg = /email not confirmed/i.test(error.message)
          ? 'Please confirm your email before logging in.'
          : /invalid login credentials/i.test(error.message)
            ? 'Invalid email or password.'
            : error.message
        return { ok: false, error: msg }
      }
      // A login is successful ONLY with a real authenticated user AND an active
      // session. Without both, treat it as a failed credential attempt and make
      // sure no partial/stale session lingers.
      if (!data?.user || !data?.session) {
        await supabase.auth.signOut().catch(() => {})
        setCurrentUser(null)
        await loadScopedData(null)
        return { ok: false, error: 'Invalid email or password.' }
      }
      // Session is valid; resolve the backing application profile. A missing
      // profile means the account was deleted/deprovisioned (or never fully
      // created) — the Auth user can still authenticate but has no investor
      // account. Fail safely: sign the orphaned session out, clear all state,
      // and never auto-recreate or elevate the account.
      const profile = await syncSession()
      if (!profile) {
        await supabase.auth.signOut().catch(() => {})
        setCurrentUser(null)
        await loadScopedData(null)
        return {
          ok: false,
          error: 'We couldn’t find your account. Please contact support.',
        }
      }
      return { ok: true, role: profile.role }
    },
    [supabase, syncSession, loadScopedData],
  )

  const loginWithGoogle = useCallback<StoreContextValue['loginWithGoogle']>(async () => {
    // Build the authorize URL without navigating, so we can verify the provider
    // is actually enabled before sending the browser away to a raw error page.
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: getClientAuthCallbackUrl(),
        skipBrowserRedirect: true,
      },
    })
    if (error) return { ok: false, error: error.message }
    if (!data?.url) return { ok: false, error: 'Unable to start Google sign-in.' }

    // Pre-flight the authorize URL. When the Google provider is not enabled,
    // Supabase responds with a 400 "provider is not enabled" body instead of a
    // redirect to Google. Detect that here and surface a friendly message.
    try {
      const res = await fetch(data.url, { redirect: 'manual' })
      // An enabled provider returns an opaque redirect (status 0) or 3xx.
      if (res.type !== 'opaqueredirect' && res.status >= 400) {
        return { ok: false, error: 'validation_failed: provider is not enabled' }
      }
    } catch {
      // Network/CORS quirks shouldn't block a correctly configured provider.
    }

    window.location.href = data.url
    return { ok: true }
  }, [supabase])

  const sendPhoneOtp = useCallback<StoreContextValue['sendPhoneOtp']>(
    async (phone, meta) => {
      const { error } = await supabase.auth.signInWithOtp({
        phone: phone.trim(),
        options: {
          // Metadata is applied to the user record created on first verify.
          data: {
            name: meta?.name ?? '',
            company: meta?.company ?? '',
          },
        },
      })
      if (error) return { ok: false, error: error.message }
      return { ok: true }
    },
    [supabase],
  )

  const verifyPhoneOtp = useCallback<StoreContextValue['verifyPhoneOtp']>(
    async (phone, token) => {
      const { error } = await supabase.auth.verifyOtp({
        phone: phone.trim(),
        token: token.trim(),
        type: 'sms',
      })
      if (error) {
        const msg = /token has expired|invalid/i.test(error.message)
          ? 'That code is invalid or has expired. Request a new one.'
          : error.message
        return { ok: false, error: msg }
      }
      await syncSession()
      return { ok: true }
    },
    [supabase, syncSession],
  )

  const logout = useCallback(async () => {
    await supabase.auth.signOut()
    privateRowsRef.current = null
    setCurrentUser(null)
    // Reload the world-readable payload so any full-resolution protected photo
    // URLs (and other premium fields) that were merged in while authenticated
    // are purged from state — logged-out visitors fall back to safe previews.
    await Promise.all([loadPublic(), loadScopedData(null)])
  }, [supabase, loadPublic, loadScopedData])

  const refresh = useCallback(async () => {
    await syncSession()
  }, [syncSession])

  /* --------------------------- investor actions --------------------------- */

  const submitOffer = useCallback<StoreContextValue['submitOffer']>(
    async (input) => {
      // The route validates the offer and stores a short-lived draft. No offer
      // exists in the database until the investor signs the agreement.
      const res = await postLead('/api/offers', input)
      if (!res.ok) return res
      return { ok: true, draftId: res.draftId }
    },
    [],
  )

  const reloadOffers = useCallback<StoreContextValue['reloadOffers']>(async () => {
    // RLS scopes the offers read to the caller's own rows (admins get all).
    const [offersRes, countsRes] = await Promise.all([
      supabase.from('offers').select('*').order('created_at', { ascending: false }),
      supabase.from('property_offer_counts').select('property_id, offer_count'),
    ])
    if (offersRes.data) setOffers(offersRes.data.map(mapOffer))
    if (countsRes.data) {
      setOfferCounts(
        Object.fromEntries(
          countsRes.data
            .filter((r) => r.property_id != null)
            .map((r) => [String(r.property_id), Number(r.offer_count) || 0]),
        ),
      )
    }
  }, [supabase])

  const submitShowing = useCallback<StoreContextValue['submitShowing']>(
    async (input) => {
      const res = await postLead('/api/showings', input)
      if (!res.ok) return res
      return { ok: true }
    },
    [],
  )

  const submitInquiry = useCallback<StoreContextValue['submitInquiry']>(
    async (input) => {
      const res = await postLead('/api/inquiries', input)
      if (!res.ok) return res
      return { ok: true }
    },
    [],
  )

  const incrementViews = useCallback<StoreContextValue['incrementViews']>(
    async (propertyId) => {
      await supabase.rpc('increment_property_views', { pid: propertyId })
      setProperties((prev) =>
        prev.map((p) => (p.id === propertyId ? { ...p, views: p.views + 1 } : p)),
      )
    },
    [supabase],
  )

  const toggleSaveProperty = useCallback<StoreContextValue['toggleSaveProperty']>(
    async (propertyId) => {
      if (!currentUser) return { ok: false, needsAuth: true }
      const wasSaved = savedPropertyIds.includes(propertyId)
      // Optimistic flip.
      setSavedPropertyIds((prev) =>
        wasSaved ? prev.filter((id) => id !== propertyId) : [...prev, propertyId],
      )
      // RLS enforces auth.uid() = user_id on both insert and delete, so a caller
      // can only ever affect their own bookmarks regardless of what we send.
      const { error } = wasSaved
        ? await supabase
            .from('saved_properties')
            .delete()
            .eq('user_id', currentUser.id)
            .eq('property_id', propertyId)
        : await supabase
            .from('saved_properties')
            .insert({ user_id: currentUser.id, property_id: propertyId })
      if (error) {
        // Roll back to the pre-toggle state.
        setSavedPropertyIds((prev) =>
          wasSaved ? [...prev, propertyId] : prev.filter((id) => id !== propertyId),
        )
        return { ok: false, error: 'Could not update your saved properties.' }
      }
      return { ok: true }
    },
    [supabase, currentUser, savedPropertyIds],
  )

  /* ----------------------------- admin actions ---------------------------- */

  const saveProperty = useCallback<StoreContextValue['saveProperty']>(
    async (draft, options, onPhotoStatus) => {
      // The caller states the mode explicitly; it is never inferred from the
      // (possibly still loading) client-side properties list.
      const isCreate = options.mode === 'create'
      // An edit always targets the ID of the record the editor was opened with.
      const property: Property = isCreate ? draft : { ...draft, id: options.original.id }
      const previousPhotos = isCreate ? [] : options.original.photos

      // Upload new photos and move any existing photo whose lock state changed
      // (private <-> public bucket). Nothing is deleted yet; on failure every
      // object created so far is removed and the stored record is untouched.
      const prepared = await preparePhotosForSave(
        supabase,
        property.id,
        property.photos,
        previousPhotos,
        onPhotoStatus,
      )
      const withStored = { ...property, photos: prepared.photos }

      // property_private.id REFERENCES properties.id, so the parent row must
      // exist before the child is written. Both rows use the same property.id.
      // Create uses insert so an ID collision fails instead of overwriting.
      // Edit uses update, which can never create a row; .single() turns
      // "no row matched" into an error instead of a silent no-op.
      const parentRow = propertyToRow(withStored)
      const pubRes = isCreate
        ? await supabase.from('properties').insert(parentRow).select('*').single()
        : await supabase
            .from('properties')
            .update(parentRow)
            .eq('id', property.id)
            .select('*')
            .single()
      if (pubRes.error) {
        // No row changed, so every object this save created is unreferenced.
        await prepared.rollback()
        throw new Error(pubRes.error.message)
      }

      const privRes = await supabase
        .from('property_private')
        .upsert(propertyToPrivateRow(withStored))
      if (privRes.error) {
        if (isCreate) {
          // Undo the half-created listing so it never shows in the marketplace.
          const undo = await supabase.from('properties').delete().eq('id', property.id)
          if (!undo.error) {
            await prepared.rollback()
            throw new Error(privRes.error.message)
          }
          // The parent row still exists and references the new files: keep them.
          console.warn('[saveProperty] could not remove partial property', undo.error)
          throw new Error(
            `Property was only partly saved (${privRes.error.message}). Please delete it and try again.`,
          )
        }
        // Edit: the parent row may now point at new files while the private row
        // still points at the old ones, so keep both sets.
        throw new Error(
          `Property details were updated but private data failed to save (${privRes.error.message}). Please save again.`,
        )
      }
      // Both rows now reference the new locations: drop superseded originals.
      await prepared.commit()
      // Local state keeps the full record so the admin keeps seeing premium data.
      const mapped: Property = pubRes.data
        ? {
            ...mapProperty(pubRes.data),
            arv: withStored.arv,
            rehabLevel: withStored.rehabLevel,
            showingInfo: withStored.showingInfo,
            photos: withStored.photos,
          }
        : withStored
      setProperties((prev) => {
        const exists = prev.some((p) => p.id === mapped.id)
        return exists
          ? prev.map((p) => (p.id === mapped.id ? mapped : p))
          : [mapped, ...prev]
      })
    },
    [supabase],
  )

  const deleteProperty = useCallback<StoreContextValue['deleteProperty']>(
    async (propertyId) => {
      await supabase.from('properties').delete().eq('id', propertyId)
      setProperties((prev) => prev.filter((p) => p.id !== propertyId))
    },
    [supabase],
  )

  const updateOfferStatus = useCallback<StoreContextValue['updateOfferStatus']>(
    async (id, status) => {
      await supabase.from('offers').update({ status }).eq('id', id)
      setOffers((prev) => prev.map((o) => (o.id === id ? { ...o, status } : o)))
    },
    [supabase],
  )

  const updateShowingStatus = useCallback<StoreContextValue['updateShowingStatus']>(
    async (id, status) => {
      await supabase.from('showings').update({ status }).eq('id', id)
      setShowings((prev) => prev.map((s) => (s.id === id ? { ...s, status } : s)))
    },
    [supabase],
  )

  const forgetOffer = useCallback<StoreContextValue['forgetOffer']>((id) => {
    const propertyId = offers.find((o) => o.id === id)?.propertyId
    setOffers((prev) => prev.filter((o) => o.id !== id))
    if (propertyId) {
      setOfferCounts((prev) => ({
        ...prev,
        [propertyId]: Math.max(0, (prev[propertyId] ?? 0) - 1),
      }))
    }
  }, [offers])

  /** Admin-only: deletes an offer together with its linked purchase agreements
   *  (signed or not) via the server route, then removes it locally. */
  const deleteOffer = useCallback<StoreContextValue['deleteOffer']>(async (id) => {
    try {
      const res = await fetch(`/api/admin/offers/${id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Unable to delete this offer.' }
      }
      forgetOffer(id)
      void globalMutate('/api/admin/agreements')
      return { ok: true }
    } catch {
      return { ok: false, error: 'Unable to delete this offer. Please try again.' }
    }
  }, [forgetOffer])

  /** Admin-only: permanently deletes one showing request via the server route. */
  const deleteShowing = useCallback<StoreContextValue['deleteShowing']>(async (id) => {
    try {
      const res = await fetch(`/api/admin/showings/${id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Unable to delete this showing.' }
      }
      setShowings((prev) => prev.filter((s) => s.id !== id))
      return { ok: true }
    } catch {
      return { ok: false, error: 'Unable to delete this showing. Please try again.' }
    }
  }, [])

  const updateInquiryStatus = useCallback<StoreContextValue['updateInquiryStatus']>(
    async (id, status) => {
      const existing = inquiries.find((i) => i.id === id)
      if (!existing || existing.status === status) return
      // "Responded" implies read; explicitly reverting to "new" via this
      // action means "treat as unread again", so it clears readAt too.
      const readAt = status === 'responded' ? existing.readAt ?? new Date().toISOString() : null
      await supabase.from('inquiries').update({ status, read_at: readAt }).eq('id', id)
      setInquiries((prev) => prev.map((i) => (i.id === id ? { ...i, status, readAt } : i)))
    },
    [supabase, inquiries],
  )

  const setInquiryRead = useCallback<StoreContextValue['setInquiryRead']>(
    async (id, read) => {
      const existing = inquiries.find((i) => i.id === id)
      if (!existing) return { ok: false, error: 'Message not found.' }
      const previousReadAt = existing.readAt
      const nextReadAt = read ? previousReadAt ?? new Date().toISOString() : null
      if ((read && previousReadAt) || (!read && !previousReadAt)) return { ok: true }
      setInquiries((prev) => prev.map((i) => (i.id === id ? { ...i, readAt: nextReadAt } : i)))
      const { error } = await supabase.from('inquiries').update({ read_at: nextReadAt }).eq('id', id)
      if (error) {
        setInquiries((prev) => prev.map((i) => (i.id === id ? { ...i, readAt: previousReadAt } : i)))
        return { ok: false, error: error.message }
      }
      return { ok: true }
    },
    [supabase, inquiries],
  )

  /** Marks a conversation as read when the admin opens it. */
  const markInquiryRead = useCallback<StoreContextValue['markInquiryRead']>(
    async (id) => { await setInquiryRead(id, true) },
    [setInquiryRead],
  )

  const archiveInquiry = useCallback<StoreContextValue['archiveInquiry']>(
    async (id, archived) => {
      await supabase.from('inquiries').update({ archived }).eq('id', id)
      setInquiries((prev) => prev.map((i) => (i.id === id ? { ...i, archived } : i)))
    },
    [supabase],
  )

  const replyToInquiry = useCallback<StoreContextValue['replyToInquiry']>(
    async (id, body) => {
      const existing = inquiries.find((i) => i.id === id)
      if (!existing) return
      const fromAdmin = currentUser?.role === 'admin'
      const reply: InquiryReply = {
        id:
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `reply-${Date.now()}`,
        body,
        author: currentUser?.name || 'Amazon Homes team',
        authorRole: fromAdmin ? 'admin' : 'investor',
        createdAt: new Date().toISOString(),
      }
      // An investor reply keeps the thread open; an admin reply resolves it.
      const nextStatus = fromAdmin ? 'responded' : 'new'
      // A fresh investor reply should resurface as unread for the admin, same
      // as it re-opened the thread by flipping status back to "new".
      const nextReadAt = fromAdmin ? existing.readAt : null
      const nextReplies = [...existing.replies, reply]
      await supabase
        .from('inquiries')
        .update({ replies: nextReplies, status: nextStatus, read_at: nextReadAt })
        .eq('id', id)
      setInquiries((prev) =>
        prev.map((i) =>
          i.id === id ? { ...i, replies: nextReplies, status: nextStatus, readAt: nextReadAt } : i,
        ),
      )
      // Deliver the reply to the other side. The server authenticates the
      // session and derives the recipient from this inquiry record
      // (admin → investor, investor → team); the client never supplies it.
      notifyReply(id)
    },
    [supabase, inquiries, currentUser],
  )

  /** Admin-only: emails the lead directly (outside the in-app thread) and
   *  marks the inquiry responded. The server independently re-verifies admin
   *  auth and derives the recipient from the stored inquiry row. */
  const sendAdminReply = useCallback<StoreContextValue['sendAdminReply']>(async (id, body) => {
    try {
      const res = await fetch(`/api/admin/inquiries/${id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: body }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Reply could not be sent.' }
      }
      setInquiries((prev) =>
        prev.map((i) =>
          i.id === id
            ? { ...i, replies: data.inquiry.replies, status: data.inquiry.status, readAt: data.inquiry.readAt }
            : i,
        ),
      )
      return { ok: true }
    } catch {
      return { ok: false, error: 'Reply could not be sent. Please try again.' }
    }
  }, [])

  /** Admin-only: permanently deletes an inquiry. The server independently
   *  re-verifies admin auth before deleting; RLS re-checks it again. */
  const deleteInquiry = useCallback<StoreContextValue['deleteInquiry']>(async (id) => {
    try {
      const res = await fetch(`/api/admin/inquiries/${id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Unable to delete this message.' }
      }
      setInquiries((prev) => prev.filter((i) => i.id !== id))
      return { ok: true }
    } catch {
      return { ok: false, error: 'Unable to delete this message. Please try again.' }
    }
  }, [])

  const startConversation = useCallback<StoreContextValue['startConversation']>(
    async (lead) => {
      // Reuse an existing thread from the same person if one exists.
      const existing = inquiries.find(
        (i) => i.email.toLowerCase() === lead.email.trim().toLowerCase(),
      )
      if (existing) return existing.id

      const { data } = await supabase
        .from('inquiries')
        .insert({
          property_id: lead.propertyId ?? null,
          name: lead.name,
          company: lead.company ?? '',
          email: lead.email,
          phone: lead.phone ?? '',
          message: lead.message,
        })
        .select('*')
        .maybeSingle()
      if (!data) return null
      const mapped = mapInquiry(data)
      setInquiries((prev) => [mapped, ...prev])
      return mapped.id
    },
    [supabase, inquiries],
  )

  const addTestimonial = useCallback<StoreContextValue['addTestimonial']>(
    async (input) => {
      const { data } = await supabase
        .from('testimonials')
        .insert({ name: input.name, role: input.role, quote: input.quote, rating: input.rating })
        .select('*')
        .maybeSingle()
      if (data) setTestimonials((prev) => [mapTestimonial(data), ...prev])
    },
    [supabase],
  )

  const deleteTestimonial = useCallback<StoreContextValue['deleteTestimonial']>(
    async (id) => {
      await supabase.from('testimonials').delete().eq('id', id)
      setTestimonials((prev) => prev.filter((t) => t.id !== id))
    },
    [supabase],
  )

  const completeAdminTour = useCallback<StoreContextValue['completeAdminTour']>(async () => {
    if (!currentUser || currentUser.role !== 'admin' || currentUser.adminTourCompletedAt) return
    const nowIso = new Date().toISOString()
    // Optimistic: mark done locally so auto-start won't retrigger this session.
    setCurrentUser((prev) => (prev ? { ...prev, adminTourCompletedAt: nowIso } : prev))
    const { error } = await supabase
      .from('profiles')
      .update({ admin_tour_completed_at: nowIso })
      .eq('id', currentUser.id)
    if (error) {
      // Roll back so a later attempt can still persist completion.
      setCurrentUser((prev) => (prev ? { ...prev, adminTourCompletedAt: null } : prev))
    }
  }, [supabase, currentUser])

  const value = useMemo<StoreContextValue>(
    () => ({
      ready,
      currentUser,
      properties,
      users,
      offers,
      offerCounts,
      showings,
      inquiries,
      testimonials,
      auditLogs,
      savedPropertyIds,
      register,
      login,
      loginWithGoogle,
      sendPhoneOtp,
      verifyPhoneOtp,
      logout,
      refresh,
      submitOffer,
      reloadOffers,
      submitShowing,
      submitInquiry,
      incrementViews,
      toggleSaveProperty,
      saveProperty,
      deleteProperty,
      updateOfferStatus,
      updateShowingStatus,
  deleteOffer,
  forgetOffer,
  deleteShowing,
      updateInquiryStatus,
  markInquiryRead,
  setInquiryRead,
  archiveInquiry,
  replyToInquiry,
      sendAdminReply,
      deleteInquiry,
      startConversation,
      addTestimonial,
      deleteTestimonial,
      completeAdminTour,
    }),
    [
      ready,
      currentUser,
      properties,
      users,
      offers,
      offerCounts,
      showings,
      inquiries,
      testimonials,
      auditLogs,
      savedPropertyIds,
      register,
      login,
      logout,
      refresh,
      submitOffer,
      reloadOffers,
      submitShowing,
      submitInquiry,
      incrementViews,
      toggleSaveProperty,
      saveProperty,
      deleteProperty,
      updateOfferStatus,
      updateShowingStatus,
  deleteOffer,
  forgetOffer,
  deleteShowing,
      updateInquiryStatus,
  markInquiryRead,
  setInquiryRead,
  archiveInquiry,
  replyToInquiry,
      sendAdminReply,
      deleteInquiry,
      startConversation,
      addTestimonial,
      deleteTestimonial,
      completeAdminTour,
    ],
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used within StoreProvider')
  return ctx
}
