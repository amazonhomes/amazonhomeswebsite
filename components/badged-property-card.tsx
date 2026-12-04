'use client'

import { BadgeDollarSign, CircleCheck, Clock3, HousePlus } from 'lucide-react'
import { PropertyCard } from '@/components/property-card'
import { STATUS_BADGE_CLASSES } from '@/components/status-badge'
import { isNewActiveListing } from '@/lib/property-sort'
import { useNow } from '@/lib/use-now'
import type { Property } from '@/lib/types'

export { isNewListing } from '@/lib/property-sort'

type StatusBadge = {
  label: 'New Listing' | 'Active' | 'Pending' | 'Sold' | 'Draft'
  className: string
  icon: typeof HousePlus
}

function getStatusBadge(property: Property, now: number | null): StatusBadge {
  if (property.publicationStatus === 'draft') {
    return { label: 'Draft', className: STATUS_BADGE_CLASSES.draft, icon: Clock3 }
  }

  if (property.status === 'sold') {
    return { label: 'Sold', className: STATUS_BADGE_CLASSES.sold, icon: BadgeDollarSign }
  }

  if (property.status === 'under-contract') {
    return { label: 'Pending', className: STATUS_BADGE_CLASSES.pending, icon: Clock3 }
  }

  return isNewActiveListing(property, now)
    ? { label: 'New Listing', className: STATUS_BADGE_CLASSES.newListing, icon: HousePlus }
    : { label: 'Active', className: STATUS_BADGE_CLASSES.active, icon: CircleCheck }
}

export function BadgedPropertyCard({ property }: { property: Property }) {
  const now = useNow()

  const badge = getStatusBadge(property, now)
  const Icon = badge.icon

  return (
    <div className="relative">
      <div className="absolute -top-3 left-3 right-3 z-20 flex items-center">
        <span className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-semibold shadow-sm ${badge.className}`}>
          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
          {badge.label}
        </span>
      </div>
      <PropertyCard property={property} />
    </div>
  )
}
