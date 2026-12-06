'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { rectSortingStrategy, SortableContext, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, ImagePlus, Loader2, Lock, LockOpen, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { LockedImage } from '@/components/locked-image'
import { formatCurrency } from '@/lib/format'
import { parseRehabLevel, REHAB_LEVELS } from '@/lib/rehab'
import { useStore } from '@/lib/store'
import { normalizeCoverPhoto, type PhotoUploadStatus } from '@/lib/property-images'
import {
  BUSINESS_TZ_LABEL,
  utcIsoToZonedInput,
  zonedInputToUtcIso,
} from '@/lib/timezone'
import type { Property, PropertyStatus, PropertyType } from '@/lib/types'
import { propertyStatusLabel } from '@/components/status-badge'

const propertyTypes: PropertyType[] = [
  'Single Family',
  'Multi Family',
  'Bungalow',
  'Colonial',
  'Ranch',
  'Tudor',
  'Fixer Upper',
]

const statuses: PropertyStatus[] = ['available', 'under-contract', 'sold', 'archived']

const numericKeys = ['price', 'arv', 'beds', 'baths', 'sqft', 'yearBuilt'] as const
type NumericKey = (typeof numericKeys)[number]
type NumericText = Record<NumericKey, string>

const requiredNumeric: Record<NumericKey, boolean> = {
  price: true,
  arv: true,
  beds: false,
  baths: false,
  sqft: false,
  yearBuilt: false,
}

const numericLabels: Record<NumericKey, string> = {
  price: 'Price',
  arv: 'ARV',
  beds: 'Beds',
  baths: 'Baths',
  sqft: 'Sqft',
  yearBuilt: 'Year built',
}

function toNumericText(p: Property): NumericText {
  return Object.fromEntries(numericKeys.map((k) => [k, String(p[k] ?? '')])) as NumericText
}

/** Empty / partial input ("", "-", ".") is not a number yet; returns null
 *  instead of coercing to 0 or NaN. */
function parseNumeric(text: string): number | null {
  if (text.trim() === '') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

function photoId(photo: Property['photos'][number]) {
  return `${photo.url || 'photo'}-${photo.alt}`
}

function SortablePhotoCard({
  photo,
  index,
  propertyId,
  onToggleLock,
  onRemove,
}: {
  photo: Property['photos'][number]
  index: number
  propertyId: string
  onToggleLock: () => void
  onRemove: () => void
}) {
  const id = photoId(photo)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const style = { transform: CSS.Transform.toString(transform), transition }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group relative overflow-hidden rounded-lg border border-border bg-background ${isDragging ? 'z-10 scale-[1.02] opacity-50 shadow-lg' : ''}`}
    >
      <LockedImage
        src={photo.url}
        alt={photo.alt || 'Property photo'}
        locked={false}
        previewUrl={photo.previewUrl}
        propertyId={propertyId}
        variant="thumb"
        compact
        deferSignedUrl
        className="aspect-[4/3] w-full"
      />
      {index === 0 && (
        <span className="absolute left-1.5 top-1.5 rounded bg-foreground px-1.5 py-0.5 text-[10px] font-semibold text-background">
          Cover · Public
        </span>
      )}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder photo ${index + 1}`}
        title="Drag to reorder"
        className="absolute bottom-1.5 left-1.5 flex min-h-9 min-w-9 cursor-grab items-center justify-center rounded bg-background/90 text-foreground shadow-sm touch-none active:cursor-grabbing"
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
      <div className="absolute right-1.5 top-1.5 flex gap-1">
        {index > 0 && (
          <button
            type="button"
            onClick={onToggleLock}
            title={photo.protected ? 'Locked — registered buyers only' : 'Public — visible to everyone'}
            className="rounded bg-background/90 p-2 text-foreground shadow-sm transition-colors hover:bg-background"
          >
            {photo.protected ? <Lock className="size-3.5 text-[var(--accent)]" aria-hidden /> : <LockOpen className="size-3.5" aria-hidden />}
            <span className="sr-only">Toggle photo lock</span>
          </button>
        )}
        <button
          type="button"
          onClick={onRemove}
          title="Remove photo"
          className="rounded bg-background/90 p-2 text-destructive shadow-sm transition-colors hover:bg-background"
        >
          <X className="size-3.5" aria-hidden />
          <span className="sr-only">Remove photo</span>
        </button>
      </div>
    </div>
  )
}

function emptyDraft(): Property {
  return {
    id: `p-${Math.random().toString(36).slice(2, 8)}`,
    address: '',
    neighborhood: '',
    city: 'Detroit',
    state: 'MI',
    zip: '',
    price: 0,
    arv: 0,
    rehabLevel: null,
    type: 'Single Family',
    status: 'available',
    publicationStatus: 'published',
    beds: 3,
    baths: 1,
    sqft: 1200,
    yearBuilt: 1950,
    lotSize: '0.1 acres',
    description: '',
    highlights: [],
    photos: [{ url: '/properties/brick-bungalow-exterior.png', alt: 'Exterior', protected: false }],
    showingInfo: 'Contact us to arrange a showing.',
    offerDeadline: null,
    createdAt: new Date().toISOString(),
    views: 0,
    featured: false,
    addressLocked: false,
    priceLocked: false,
    financialsLocked: false,
  }
}

export function PropertyEditor({
  property,
  open,
  onOpenChange,
}: {
  property: Property | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { saveProperty } = useStore()
  const [draft, setDraft] = useState<Property>(() => ({
    ...(property ?? emptyDraft()),
    photos: normalizeCoverPhoto(property?.photos ?? emptyDraft().photos),
  }))
  const [highlightsText, setHighlightsText] = useState(
    (property?.highlights ?? []).join('\n'),
  )
  // Numeric inputs are edited as raw text so a field can be temporarily empty;
  // conversion to numbers happens only on submit.
  const [numText, setNumText] = useState<NumericText>(() => toNumericText(draft))
  const fileInputRef = useRef<HTMLInputElement>(null)
  const objectUrlsRef = useRef(new Set<string>())
  const [photoStatuses, setPhotoStatuses] = useState<Record<string, { status: PhotoUploadStatus; error?: string }>>({})

  function numInputProps(key: NumericKey) {
    return {
      type: 'number' as const,
      inputMode: 'decimal' as const,
      value: numText[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        const value = e.target.value
        setNumText((t) => ({ ...t, [key]: value }))
      },
      required: saveMode === 'publish' && requiredNumeric[key],
    }
  }

  const arvNum = parseNumeric(numText.arv)
  const priceNum = parseNumeric(numText.price)
  const estimatedSpread = arvNum !== null && priceNum !== null ? arvNum - priceNum : null

  function set<K extends keyof Property>(key: K, value: Property[K]) {
    setDraft((d) => ({ ...d, [key]: value }))
  }

  function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    const images = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (images.length === 0) {
      toast.error('Please choose image files only.')
      return
    }
    const additions = images.map((file) => {
      const url = URL.createObjectURL(file)
      objectUrlsRef.current.add(url)
      return { url, file, alt: file.name.replace(/\.[^.]+$/, ''), protected: true as const }
    })
    setDraft((d) => ({
      ...d,
      photos: [...d.photos, ...additions.map((photo) => ({ ...photo, protected: d.photos.length > 0 }))],
    }))
    setPhotoStatuses((current) => Object.fromEntries([
      ...Object.entries(current),
      ...additions.map((photo) => [photoId(photo), { status: 'queued' as PhotoUploadStatus }]),
    ]))
    toast.success(`${images.length} photo${images.length > 1 ? 's' : ''} added`)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function removePhoto(index: number) {
    setDraft((d) => {
      const photo = d.photos[index]
      if (photo?.url.startsWith('blob:')) {
        URL.revokeObjectURL(photo.url)
        objectUrlsRef.current.delete(photo.url)
      }
      return { ...d, photos: d.photos.filter((_, i) => i !== index) }
    })
  }

  function togglePhotoLock(index: number) {
    if (index === 0) return
    setDraft((d) => ({
      ...d,
      photos: normalizeCoverPhoto(d.photos.map((p, i) =>
        i === index ? { ...p, protected: !p.protected } : p,
      )),
    }))
  }

  function handleDragStart(event: DragStartEvent) {
    setActivePhotoId(String(event.active.id))
  }

  function handleDragEnd(event: DragEndEvent) {
    setActivePhotoId(null)
    const { active, over } = event
    if (!over || active.id === over.id) return
    setDraft((current) => {
      const oldIndex = current.photos.findIndex((photo) => photoId(photo) === active.id)
      const newIndex = current.photos.findIndex((photo) => photoId(photo) === over.id)
      return oldIndex < 0 || newIndex < 0
        ? current
        : { ...current, photos: normalizeCoverPhoto(arrayMove(current.photos, oldIndex, newIndex)) }
    })
  }

  const [saving, setSaving] = useState(false)
  const [saveMode, setSaveMode] = useState<'draft' | 'publish'>('publish')
  const saveModeRef = useRef<'draft' | 'publish'>('publish')
  const formRef = useRef<HTMLFormElement>(null)
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null)
  const [portalMounted, setPortalMounted] = useState(false)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  )
  useEffect(() => {
    setPortalMounted(true)
    return () => {
      setPortalMounted(false)
      for (const url of objectUrlsRef.current) URL.revokeObjectURL(url)
      objectUrlsRef.current.clear()
    }
  }, [])

  // A ref (not state) so a rapid double-click can't slip past before re-render.
  const submittingRef = useRef(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current) return
    const mode = saveModeRef.current

    const numbers = {} as Record<NumericKey, number>
    for (const key of numericKeys) {
      const parsed = parseNumeric(numText[key])
      if (mode === 'publish' && parsed === null && requiredNumeric[key]) {
        toast.error(`${numericLabels[key]} is required.`)
        return
      }
      numbers[key] = parsed ?? 0
    }

    if (mode === 'publish' && !draft.rehabLevel) {
      toast.error('Estimated rehab is required. Choose Light, Medium, or Large.')
      return
    }

    if (mode === 'publish' && (!draft.address.trim() || !draft.city.trim() || !draft.zip.trim() || !draft.description.trim())) {
      toast.error('Address, city, ZIP, and description are required to publish.')
      return
    }

    // A protected photo with an empty url is the redacted public copy; saving
    // it would wipe the stored private original, so refuse instead.
    if (draft.photos.some((p) => !p.url)) {
      toast.error('Photos are still loading. Close the editor and reopen it, then try again.')
      return
    }

    const highlights = highlightsText
      .split('\n')
      .map((h) => h.trim())
      .filter(Boolean)
    submittingRef.current = true
    setSaving(true)
    try {
      await saveProperty(
        {
          ...draft,
          ...numbers,
          status: draft.status,
          publicationStatus: mode === 'draft' ? 'draft' : 'published',
          highlights,
          },
          property ? { mode: 'edit', original: property } : { mode: 'create' },
          (photo, status, error) => setPhotoStatuses((current) => ({
            ...current,
            [photoId(photo)]: { status, error },
          })),
        )
        for (const url of objectUrlsRef.current) URL.revokeObjectURL(url)
        objectUrlsRef.current.clear()
        toast.success(
          mode === 'draft'
            ? 'Draft saved'
            : property
              ? 'Property updated'
              : 'Property published',
        )
      onOpenChange(false)
    } catch (err) {
      // Never expose an original on failure — keep the dialog open and report.
      toast.error(
        err instanceof Error && err.message
          ? `Could not save property: ${err.message}`
          : 'Could not save property. Please try again.',
      )
    } finally {
      submittingRef.current = false
      saveModeRef.current = 'publish'
      setSaveMode('publish')
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{property ? 'Edit property' : 'Add property'}</DialogTitle>
          <DialogDescription>
            {property
              ? 'Update the listing details below.'
              : 'Create a new listing for the buyers list.'}
          </DialogDescription>
        </DialogHeader>

        <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
  <Field label="Address">
  <Input value={draft.address} onChange={(e) => set('address', e.target.value)} required={saveMode === 'publish'} />
  <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
    <input type="checkbox" checked={draft.addressLocked} onChange={(e) => set('addressLocked', e.target.checked)} />
    Hide exact address from logged-out visitors
  </label>
  </Field>
            <Field label="City">
              <Input value={draft.city} onChange={(e) => set('city', e.target.value)} required={saveMode === 'publish'} />
            </Field>
            <Field label="ZIP">
              <Input value={draft.zip} onChange={(e) => set('zip', e.target.value)} required={saveMode === 'publish'} />
            </Field>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label>Property photos</Label>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{draft.photos.length} added</span>
                {saving && <span>{Object.values(photoStatuses).filter((item) => item.status === 'complete').length} of {draft.photos.length} photos completed</span>}
                {Object.values(photoStatuses).some((item) => item.status === 'failed') && !saving && (
                  <Button type="button" variant="outline" size="sm" onClick={() => formRef.current?.requestSubmit()}>
                    Retry failed
                  </Button>
                )}
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/40 px-4 py-6 text-center transition-colors hover:border-[var(--accent)] hover:bg-muted"
            >
              <ImagePlus className="size-6 text-muted-foreground" aria-hidden />
              <span className="text-sm font-medium text-foreground">
                Upload property photos
              </span>
              <span className="text-xs text-muted-foreground">
                Click to browse — JPG or PNG, multiple allowed
              </span>
            </button>

            {draft.photos.length > 0 && (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={handleDragStart}
                onDragCancel={() => setActivePhotoId(null)}
                onDragEnd={handleDragEnd}
              >
                <SortableContext items={draft.photos.map(photoId)} strategy={rectSortingStrategy}>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {draft.photos.map((photo, i) => (
                      <div key={photoId(photo)} className="relative">
                      <SortablePhotoCard
                        photo={photo}
                        index={i}
                        propertyId={draft.id}
                        onToggleLock={() => togglePhotoLock(i)}
                        onRemove={() => removePhoto(i)}
                      />
                      {photoStatuses[photoId(photo)] && photoStatuses[photoId(photo)].status !== 'complete' && (
                        <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-background/90 px-1.5 py-0.5 text-[10px] font-medium text-foreground shadow-sm">
                          {photoStatuses[photoId(photo)].status === 'failed' ? 'Failed' : photoStatuses[photoId(photo)].status.replace('-', ' ')}
                        </span>
                      )}
                      </div>
                    ))}
                  </div>
                </SortableContext>
                {portalMounted &&
                  createPortal(
                    <DragOverlay>
                      {activePhotoId ? (
                        <div className="w-[calc((min(100vw,42rem)-1.5rem)/3)] max-w-[12rem] overflow-hidden rounded-lg border border-border bg-background opacity-90 shadow-xl">
                          <LockedImage
                            src={draft.photos.find((photo) => photoId(photo) === activePhotoId)?.url ?? ''}
                            alt="Dragging property photo"
                            locked={false}
                            previewUrl={draft.photos.find((photo) => photoId(photo) === activePhotoId)?.previewUrl}
                            propertyId={draft.id}
                            variant="thumb"
                            compact
                            className="aspect-[4/3] w-full"
                          />
                        </div>
                      ) : null}
                    </DragOverlay>,
                    document.body,
                  )}

              </DndContext>
            )}
            <p className="text-xs text-muted-foreground">
              The first photo is the cover. Use the lock toggle to hide interior
              shots behind the buyer registration gate.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
  <Field label="Price">
  <Input {...numInputProps('price')} />
  <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
    <input type="checkbox" checked={draft.priceLocked} onChange={(e) => set('priceLocked', e.target.checked)} />
    Hide price from logged-out visitors
  </label>
  </Field>
            <Field label="ARV">
              <Input {...numInputProps('arv')} />
            </Field>
            <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-3">
              <input
                type="checkbox"
                checked={draft.financialsLocked}
                onChange={(e) => set('financialsLocked', e.target.checked)}
              />
              Hide financials from logged-out visitors
            </label>
            <Field label="Est. rehab">
              <Select
                value={draft.rehabLevel ?? undefined}
                onValueChange={(v) => set('rehabLevel', parseRehabLevel(v))}
              >
                <SelectTrigger aria-label="Estimated rehab">
                  <SelectValue placeholder="Select scope" />
                </SelectTrigger>
                <SelectContent>
                  {REHAB_LEVELS.map((l) => (
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <p className="-mt-2 text-sm text-muted-foreground" aria-live="polite">
            Estimated spread (ARV − price):{' '}
            <span className="font-semibold text-foreground">
              {estimatedSpread === null ? '—' : formatCurrency(estimatedSpread)}
            </span>
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type">
              <Select value={draft.type} onValueChange={(v) => set('type', v as PropertyType)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {propertyTypes.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Status">
              <Select value={draft.status} onValueChange={(v) => set('status', v as PropertyStatus)}>
                <SelectTrigger>
                  <SelectValue>
                    {(value: PropertyStatus) => propertyStatusLabel(value)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {statuses.map((s) => (
                    <SelectItem key={s} value={s}>
                      {propertyStatusLabel(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

  <Field label={`Offer Deadline (Optional) (${BUSINESS_TZ_LABEL})`}>
  <label className="flex items-center gap-2 text-sm font-medium text-foreground">
  <input
  type="checkbox"
  checked={Boolean(draft.offerDeadline)}
  onChange={(e) => {
  set('offerDeadline', e.target.checked ? new Date(Date.now() + 7 * 86400000).toISOString() : null)
  }}
  />
  Enable offer deadline
  </label>
  {draft.offerDeadline && (
  <Input
  type="datetime-local"
  value={utcIsoToZonedInput(draft.offerDeadline)}
  onChange={(e) => set('offerDeadline', e.target.value ? zonedInputToUtcIso(e.target.value) : null)}
  />
  )}
  <p className="text-xs text-muted-foreground">
  {draft.offerDeadline
  ? `Entered and shown in ${BUSINESS_TZ_LABEL}. Offers are blocked once this passes.`
  : 'No deadline is set. Enable this option to choose when offers are due.'}
  </p>
  </Field>

          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Beds">
              <Input {...numInputProps('beds')} />
            </Field>
            <Field label="Baths">
              <Input {...numInputProps('baths')} />
            </Field>
            <Field label="Sqft">
              <Input {...numInputProps('sqft')} />
            </Field>
            <Field label="Year built">
              <Input {...numInputProps('yearBuilt')} />
            </Field>
          </div>

          <Field label="Description">
            <Textarea
              value={draft.description}
              onChange={(e) => set('description', e.target.value)}
              rows={3}
              required={saveMode === 'publish'}
            />
          </Field>

          <Field label="Highlights (one per line)">
            <Textarea
              value={highlightsText}
              onChange={(e) => setHighlightsText(e.target.value)}
              rows={3}
              placeholder={'Below-market deal\nStrong rental area'}
            />
          </Field>

          <Field label="Showing information">
            <Textarea
              value={draft.showingInfo}
              onChange={(e) => set('showingInfo', e.target.value)}
              rows={2}
            />
          </Field>

          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={draft.featured}
              onChange={(e) => set('featured', e.target.checked)}
              className="size-4 accent-[var(--accent)]"
            />
            Feature on homepage
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              value="draft"
              formNoValidate
              variant="secondary"
              onClick={() => {
                saveModeRef.current = 'draft'
                setSaveMode('draft')
              }}
              disabled={saving}
            >
              Save as Draft
            </Button>
            <Button
            type="submit"
            disabled={saving}
            aria-busy={saving}
            onClick={() => {
              saveModeRef.current = 'publish'
              setSaveMode('publish')
            }}
          >
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {saving
              ? saveMode === 'draft' ? 'Saving draft...' : 'Publishing...'
              : property?.publicationStatus === 'draft' ? 'Publish Property' : property ? 'Save changes' : 'Publish Property'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  )
}
