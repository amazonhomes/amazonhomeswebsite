'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { AgreementsPortal } from '@/components/account/agreements-portal'
import { SiteHeader } from '@/components/site-header'
import { useStore } from '@/lib/store'

export default function AccountAgreementsPage() {
  const router = useRouter()
  const { ready, currentUser } = useStore()

  useEffect(() => {
    if (ready && !currentUser) router.replace('/login?redirect=/account/agreements')
  }, [ready, currentUser, router])

  if (!ready || !currentUser) return <div className="flex min-h-dvh items-center justify-center"><p className="text-sm text-muted-foreground">Loading…</p></div>
  return <><SiteHeader /><AgreementsPortal /></>
}