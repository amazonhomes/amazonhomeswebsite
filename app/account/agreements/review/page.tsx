import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PurchaseAgreementReview } from '@/components/account/purchase-agreement-review'
import { createClient } from '@/lib/supabase/server'

export const metadata: Metadata = {
  title: 'Review Purchase and Sale Agreement',
  description: 'Review and electronically sign your Amazon Homes Purchase and Sale Agreement.',
  robots: { index: false, follow: false },
}

export default async function AgreementReviewPage({ searchParams }: { searchParams: Promise<{ offerId?: string; agreementId?: string; draftId?: string }> }) {
  const { offerId, agreementId, draftId } = await searchParams
  if (!offerId && !agreementId && !draftId) redirect('/account/offers')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    const param = draftId ? `draftId=${encodeURIComponent(draftId)}`
      : agreementId ? `agreementId=${encodeURIComponent(agreementId)}`
      : `offerId=${encodeURIComponent(offerId ?? '')}`
    redirect(`/login?redirect=${encodeURIComponent(`/account/agreements/review?${param}`)}`)
  }
  return <PurchaseAgreementReview offerId={offerId} agreementId={agreementId} draftId={draftId} />
}
