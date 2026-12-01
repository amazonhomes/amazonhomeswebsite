import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PurchaseAgreementReview } from '@/components/account/purchase-agreement-review'
import { createClient } from '@/lib/supabase/server'

export const metadata: Metadata = {
  title: 'Review Purchase and Sale Agreement',
  description: 'Review and electronically sign your Amazon Homes Purchase and Sale Agreement.',
  robots: { index: false, follow: false },
}

export default async function AgreementReviewPage({ searchParams }: { searchParams: Promise<{ offerId?: string; agreementId?: string }> }) {
  const { offerId, agreementId } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    const next = `/account/agreements/review?${agreementId ? `agreementId=${encodeURIComponent(agreementId)}` : `offerId=${encodeURIComponent(offerId ?? '')}`}`
    redirect(`/login?redirect=${encodeURIComponent(next)}`)
  }
  if (!offerId && !agreementId) redirect('/account/offers')
  return <PurchaseAgreementReview offerId={offerId} agreementId={agreementId} />
}