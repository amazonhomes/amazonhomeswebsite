'use client'

import Link from 'next/link'
import { notFound, useParams } from 'next/navigation'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  ArrowLeft,
  Bath,
  BedDouble,
  Bookmark,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Eye,
  Flame,
  Lock,
  MapPin,
  Maximize2,
  Ruler,
  TrendingUp,
} from 'lucide-react'
import { PageShell } from '@/components/page-shell'
import { OfferForm } from '@/components/forms/offer-form'
import { ShowingForm } from '@/components/forms/showing-form'
import { LockedImage } from '@/components/locked-image'
import { PropertyPhotoViewer } from '@/components/property-photo-viewer'
import { PhotoThumbnailCarousel } from '@/components/photo-thumbnail-carousel'
import { OfferCountdown } from '@/components/offer-countdown'
import { StatusBadge } from '@/components/status-badge'
import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { ImageOff, Link2, MapPinnedIcon } from 'lucide-react'
import { withUtm } from '@/lib/utm'
import { useCountdown } from '@/lib/use-countdown'
import { cn } from '@/lib/utils'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { formatCurrency, formatDate } from '@/lib/format'
import { rehabLevelLabel } from '@/lib/rehab'
import { useStore } from '@/lib/store'
import type { Property } from '@/lib/types'

export default function PropertyDetailPage() {
  const params = useParams<{ id: string }>()
  const {
    properties,
    currentUser,
    incrementViews,
    offerCounts,
    ready,
    savedPropertyIds,
    toggleSaveProperty,
  } = useStore()
  const property = properties.find((p) => p.id === params.id)
  const isAuthed = Boolean(currentUser)
  const offerCount = property ? offerCounts[property.id] ?? 0 : 0
  const [activePhoto, setActivePhoto] = useState(0)
  const [viewerOpen, setViewerOpen] = useState(false)
  const countdown = useCountdown(property?.offerDeadline ?? null)
  const offersClosed = property?.offerDeadline ? Boolean(countdown?.expired) : false
  const saved = property ? savedPropertyIds.includes(property.id) : false

  async function onToggleSave() {
    if (!property) return
    if (!currentUser) {
      toast('Log in to save this property', {
        action: { label: 'Log in', onClick: () => (window.location.href = '/login') },
      })
      return
    }
    const result = await toggleSaveProperty(property.id)
    if (!result.ok && result.error) toast.error(result.error)
  }

  useEffect(() => {
    if (property) incrementViews(property.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id])

  // Rehab is now a category (Light/Medium/Large), so it no longer enters the math.
  const spread = useMemo(() => (property ? property.arv - property.price : 0), [property])

  if (ready && !property) notFound()
  if (!property) return null

  const canTransact = property.status === 'available' || property.status === 'under-contract'
  const photoCount = property.photos.length
  const coverIndex = Math.min(activePhoto, Math.max(photoCount - 1, 0))
  const cover = property.photos[coverIndex] as (typeof property.photos)[number] | undefined
  const coverLocked = Boolean(cover?.protected) && !isAuthed
  const stepPhoto = (delta: number) =>
    setActivePhoto((i) => (((i + delta) % photoCount) + photoCount) % photoCount)

  return (
    <PageShell>
      <div className="mx-auto max-w-6xl px-4 py-6">
        <Button variant="ghost" size="sm" asChild className="mb-4 -ml-2">
          <Link href="/properties">
            <ArrowLeft className="size-4" /> Back to properties
          </Link>
        </Button>

        {/* Mobile order: gallery + heading → deal panel → details.
            Desktop: gallery + details on the left, sticky deal panel (with summary) on the right. */}
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[1.6fr_1fr]">
          <div className="flex flex-col gap-6 lg:col-start-1 lg:row-start-1">
            <div className="flex flex-col gap-3">
              {cover ? (
              <>
              <div className="relative">
                <LockedImage
                  src={cover.url}
                  alt={cover.alt}
                  locked={coverLocked}
                  previewUrl={cover.previewUrl}
                  propertyId={property.id}
                  priority
                  className="aspect-[16/10] w-full rounded-lg"
                />
                {!coverLocked && (
                  <button
                    type="button"
                    onClick={() => setViewerOpen(true)}
                    aria-label={`Open photo ${coverIndex + 1} of ${photoCount} fullscreen`}
                    className="absolute inset-0 cursor-zoom-in rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  />
                )}
                 {photoCount > 1 && (
                  <div
                    inert
                    aria-hidden="true"
                    className="pointer-events-none absolute size-px overflow-hidden opacity-0"
                  >
                    {Array.from(
                      new Set([(coverIndex + 1) % photoCount, (coverIndex - 1 + photoCount) % photoCount]),
                    ).map((i) => (
                      <LockedImage
                        key={i}
                        src={property.photos[i].url}
                        alt=""
                        locked={property.photos[i].protected && !isAuthed}
                        previewUrl={property.photos[i].previewUrl}
                        propertyId={property.id}
                        compact
                        className="size-px"
                      />
                    ))}
                  </div>
                )}
                <span className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white tabular-nums">
                  {coverIndex + 1} of {photoCount}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant= 'glass'
                  onClick={() => setViewerOpen(true)}
                  className="absolute right-3 bottom-3 shadow-sm"
                >
                  <Maximize2 className="size-4" /> Fullscreen
                </Button>
              </div>
              <PhotoThumbnailCarousel
                photos={property.photos}
                activeIndex={coverIndex}
                onSelect={setActivePhoto}
                isAuthed={isAuthed}
                propertyId={property.id}
              />
              <PropertyPhotoViewer
                open={viewerOpen}
                onOpenChange={setViewerOpen}
                photos={property.photos}
                index={coverIndex}
                onIndexChange={setActivePhoto}
                isAuthed={isAuthed}
                propertyId={property.id}
                title={property.address}
              />
              </>
              ) : (
                <div className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 rounded-lg bg-muted text-muted-foreground">
                  <ImageOff className="size-6" aria-hidden="true" />
                  <p className="text-sm">No photos yet</p>
                </div>
              )}
              {!isAuthed && property.photos.some((p) => p.protected) && (
                <div className="flex items-center justify-between gap-4 rounded-md border border-border bg-secondary px-4 py-3">
                  <p className="flex items-center gap-2 text-sm text-foreground">
                    <Lock className="size-4 text-primary" />
                    {property.photos.filter((p) => p.protected).length} interior
                    photos are locked.
                  </p>
                  <Button size="sm" asChild>
                    <Link href={`/register?redirect=/properties/${property.id}`}>
                      Unlock
                    </Link>
                  </Button>
                </div>
              )}
            </div>
          </div>

          <aside className="lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-fit lg:self-start">
            <div className="flex min-w-0 flex-col gap-5 rounded-lg border border-border bg-card p-5 sm:p-6">
              <PropertyHeading property={property} isAuthed={isAuthed} />

              <dl className="flex flex-col gap-2.5 rounded-md bg-secondary p-4 text-sm">
                <Row label="After-Repair Value (ARV)" value={formatCurrency(property.arv)} />
                <Row label="Estimated Rehab" value={rehabLevelLabel(property.rehabLevel)} />
                <div className="my-1 h-px bg-border" />
                {isAuthed || !property.financialsLocked ? (
                  <Row
                    label="Estimated Spread (ARV − price)"
                    value={formatCurrency(spread)}
                    emphasize
                  />
                ) : (
                  <LockedValueCard
                    label="Estimated spread locked"
                    placeholder="$00,000"
                    redirect={`/register?redirect=/properties/${property.id}`}
                  />
                )}
              </dl>

              {canTransact && property.offerDeadline && (
                <OfferCountdown deadline={property.offerDeadline} />
              )}

              {canTransact ? (
                offersClosed ? (
                  <div className="flex flex-col gap-2.5">
                    <p className="rounded-md bg-secondary px-3 py-2 text-center text-sm text-muted-foreground">
                      Offer submission for this property has closed.
                    </p>
                    {isAuthed && <ShowingDialog property={property} />}
                  </div>
                ) : isAuthed ? (
                  <div className="flex flex-col gap-2.5">
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button size="lg">Submit an offer</Button>
                      </DialogTrigger>
                      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                        <DialogHeader>
                          <DialogTitle>Submit an offer</DialogTitle>
                          <DialogDescription>
                            {property.address} · Asking {formatCurrency(property.price)}
                          </DialogDescription>
                        </DialogHeader>
                        <OfferForm property={property} />
                      </DialogContent>
                    </Dialog>
                    <ShowingDialog property={property} />
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <Button size="lg" asChild>
                      <Link href={`/register?redirect=/properties/${property.id}`}>
                        Register to make an offer
                      </Link>
                    </Button>
                    <Button size="lg" variant="outline" asChild>
                      <Link href={`/login?redirect=/properties/${property.id}`}>
                        Log in
                      </Link>
                    </Button>
                  </div>
                )
              ) : (
                <p className="rounded-md bg-secondary px-3 py-2 text-center text-sm text-muted-foreground">
                  This property is {property.status}.
                </p>
              )}

              <Button
                type="button"
                size="lg"
                variant="ghost"
                onClick={onToggleSave}
                aria-pressed={saved}
                className="justify-center gap-2"
              >
                <Bookmark className={cn('size-4', saved && 'fill-current')} />
                {saved ? 'Saved' : 'Save property'}
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                Sold as-is. Figures are estimates, not guarantees.
              </p>
            </div>
          </aside>

          <div className="flex flex-col gap-6 lg:col-start-1 lg:row-start-2">
            <div>
              <h2 className="font-display text-xl font-bold text-foreground">
                About this property
              </h2>
              <p className="mt-2 leading-relaxed text-muted-foreground">
                {property.description}
              </p>
            </div>

            <div>
              <h2 className="font-display text-xl font-bold text-foreground">Location</h2>
              {isAuthed || !property.addressLocked ? (
                <div className="mt-3 overflow-hidden rounded-lg border border-border">
                  <iframe
                    title={`Map of ${property.address}`}
                    src={`https://www.google.com/maps?q=${encodeURIComponent(
                      `${property.address}, ${property.city}, ${property.state} ${property.zip}`,
                    )}&output=embed`}
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    className="aspect-[16/9] w-full"
                  />
                  <a
                    href={withUtm(
                      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                        `${property.address}, ${property.city}, ${property.state} ${property.zip}`,
                      )}`,
                      { utm_campaign: 'property_map' },
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 border-t border-border bg-card px-4 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-secondary"
                  >
                    <MapPin className="size-4 text-accent" />
                    Open in Google Maps
                  </a>
                </div>
              ) : (
                <div className="mt-3 flex items-center justify-between gap-4 rounded-lg border border-dashed border-border p-4">
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Lock className="size-4" /> The exact location and map unlock
                    after you register.
                  </p>
                  <Button size="sm" asChild>
                    <Link href={`/register?redirect=/properties/${property.id}`}>Unlock</Link>
                  </Button>
                </div>
              )}
            </div>

            <div>
              <h2 className="font-display text-xl font-bold text-foreground">Highlights</h2>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {property.highlights.map((h) => (
                  <li
                    key={h}
                    className="flex items-start gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground"
                  >
                    <TrendingUp className="mt-0.5 size-4 shrink-0 text-accent" />
                    {h}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="font-display text-xl font-bold text-foreground">
                Showing information
              </h2>
              {isAuthed ? (
                <p className="mt-2 rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
                  {property.showingInfo}
                </p>
              ) : (
                <div className="mt-2 flex items-center justify-between gap-4 rounded-md border border-dashed border-border p-4">
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Lock className="size-4" /> Showing details are visible to
                    registered investors.
                  </p>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/login?redirect=/properties/${property.id}`}>Log in</Link>
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </PageShell>
  )
}

/** Top of the deal panel, rendered once for every breakpoint:
 *  status row → address → asking price → location → listed date → key facts. */
function LockedValueCard({
  label,
  placeholder,
  redirect,
  className,
}: {
  label: string
  placeholder: ReactNode
  redirect: string
  className?: string
}) {
  return (
    <div className={cn('relative block w-full max-w-full overflow-hidden rounded-md bg-secondary p-4', className)}>
      <div className="flex w-full min-h-[4.5rem] flex-col justify-center gap-1 text-sm blur-sm select-none" aria-hidden="true">
        {typeof placeholder === 'string' ? <span>{placeholder}</span> : placeholder}
      </div>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/40 px-3 text-center">
        <Lock className="size-5 text-accent" aria-hidden="true" />
        <p className="text-xs font-medium text-foreground">{label}</p>
        <Button size="sm" className="max-w-full" asChild>
          <Link href={redirect}>Register to view</Link>
        </Button>
      </div>
    </div>
  )
}

function PropertyHeading({ property, isAuthed }: { property: Property; isAuthed: boolean }) {
  const fullAddress = `${property.address}, ${property.city}, ${property.state} ${property.zip}`
  const showLocation = isAuthed || !property.addressLocked
  return (
    <div className="flex w-full min-w-0 flex-col items-stretch">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={property.status} publicationStatus={property.publicationStatus} />
        <span className="rounded-sm bg-secondary px-2.5 py-1 text-xs font-semibold text-foreground">
          {property.type}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {showLocation && (
            <CopyButton
              iconOnly
              variant="ghost"
              value={fullAddress}
              label="Copy address"
              copiedLabel="Address copied"
              icon={<MapPinnedIcon className="size-4" />}
              toastMessage="Address copied to clipboard"
              className="text-muted-foreground hover:text-foreground"
            />
          )}
          <CopyButton
            iconOnly
            variant="ghost"
            getValue={() => (typeof window !== 'undefined' ? window.location.href : '')}
            label="Copy link"
            copiedLabel="Link copied"
            icon={<Link2 className="size-4" />}
            toastMessage="Share link copied to clipboard"
            className="text-muted-foreground hover:text-foreground"
          />
        </div>
      </div>
      {property.addressLocked ? (
        <LockedValueCard
          className="mt-3"
          label="Location locked"
          placeholder={
            <>
              <span>0000 Example St</span>
              <span>Detroit, MI 00000</span>
            </>
          }
          redirect={`/register?redirect=/properties/${property.id}`}
        />
      ) : (
        <h1 className="mt-3 break-words text-balance font-display text-[1.625rem] font-bold leading-tight tracking-tight text-foreground sm:text-[2rem] lg:text-[2rem]">
          {property.address}, {property.city}, {property.state} {property.zip}
        </h1>
      )}
      <div className="mt-3 w-full self-stretch">
        <p className="text-sm text-muted-foreground">Asking price</p>
        {property.priceLocked ? (
          <LockedValueCard
            label="Price locked"
            placeholder="$000,000"
            redirect={`/register?redirect=/properties/${property.id}`}
          />
        ) : (
          <p className="font-display text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {formatCurrency(property.price)}
          </p>
        )}
      </div>
      {showLocation && (
        <p className="mt-4 flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0" />
           {property.city}, {property.state} {property.zip}
        </p>
      )}
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <CalendarClock className="size-3.5" />
        Listed {formatDate(property.createdAt)}
      </p>

      <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border text-center min-[380px]:grid-cols-4">
        <Fact icon={BedDouble} label="Beds" value={String(property.beds)} />
        <Fact icon={Bath} label="Baths" value={String(property.baths)} />
        <Fact icon={Ruler} label="Sqft" value={property.sqft.toLocaleString()} />
        <Fact
          icon={CalendarClock}
          label="Built"
          value={property.yearBuilt ? String(property.yearBuilt) : '—'}
        />
      </dl>
    </div>
  )
}

function ShowingDialog({ property }: { property: Property }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="lg" variant="outline">
          Request a showing
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Request a showing</DialogTitle>
          <DialogDescription>Schedule a walkthrough of {property.address}.</DialogDescription>
        </DialogHeader>
        <ShowingForm property={property} />
      </DialogContent>
    </Dialog>
  )
}

function Fact({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof BedDouble
  label: string
  value: string
}) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-0.5 bg-card px-1 py-2.5">
      <Icon className="size-4 text-primary" aria-hidden="true" />
      <dd className="font-display text-sm font-bold text-foreground">{value}</dd>
      <dt className="text-xs text-muted-foreground">{label}</dt>
    </div>
  )
}

function Row({
  label,
  value,
  emphasize,
}: {
  label: string
  value: string
  emphasize?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={
          emphasize
            ? 'font-display text-base font-bold text-foreground'
            : 'font-medium text-foreground'
        }
      >
        {value}
      </dd>
    </div>
  )
}
