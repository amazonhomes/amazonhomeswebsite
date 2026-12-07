'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { useRouter } from 'next/navigation'
import { FileSignature, LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { AssignmentAgreementDocument } from '@/components/account/assignment-agreement-document'
import { PurchaseAgreementDocument } from '@/components/account/purchase-agreement-document'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ASSIGNMENT_AGREEMENT_VERSION, ASSIGNMENT_CONSENT_TEXT } from '@/lib/assignment-agreement-content'
import { useStore } from '@/lib/store'

const PURCHASE_CONSENT_TEXT = 'I have reviewed this Purchase and Sale Agreement and agree to its terms. I intend my typed name below to serve as my electronic signature.'
const LEGAL_NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’.-]*(?:\s+[\p{L}\p{M}][\p{L}\p{M}'’.-]*)+$/u

type AgreementResponse = { agreementId: string; agreementVersion?: string; status: string; contractData: Record<string, unknown>; agreementDate: string; signedAt: string | null; typedLegalName: string | null }

async function prepareAgreement([url, offerId, agreementId, draftId]: readonly [string, string, string, string]): Promise<AgreementResponse> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ offerId: offerId || undefined, agreementId: agreementId || undefined, draftId: draftId || undefined }),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Unable to prepare your agreement.')
  return { ...result, contractData: result.contractData ?? {} }
}

export function PurchaseAgreementReview({ offerId = '', agreementId = '', draftId = '' }: { offerId?: string; agreementId?: string; draftId?: string }) {
  const router = useRouter()
   const { reloadOffers } = useStore()
  const { data, error, isLoading, mutate } = useSWR<AgreementResponse, Error>(
     offerId || agreementId || draftId ? ['/api/agreements/review', offerId, agreementId, draftId] as const : null,
    prepareAgreement,
    { shouldRetryOnError: false, revalidateOnFocus: true, refreshInterval: 15000 },
  )
  const [legalName, setLegalName] = useState('')
  const [buyerCapacity, setBuyerCapacity] = useState('')
  const [consent, setConsent] = useState(false)
  const [signing, setSigning] = useState(false)
  const [signedComplete, setSignedComplete] = useState(false)
  const [signedAt, setSignedAt] = useState<string | null>(null)

  const isAssignment = data?.agreementVersion === ASSIGNMENT_AGREEMENT_VERSION
  const agreementName = isAssignment ? 'Real Estate Assignment Agreement' : 'Purchase and Sale Agreement'
  const consentText = isAssignment ? ASSIGNMENT_CONSENT_TEXT : PURCHASE_CONSENT_TEXT

  const legalNameIsValid = LEGAL_NAME_RE.test(legalName.trim())
  const canSign = Boolean(data && data.status === 'pending_investor' && legalNameIsValid && consent && !signing)

  async function signAgreement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data || !canSign) return
    setSigning(true)
    try {
      const response = await fetch(`/api/agreements/${data.agreementId}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ legalName, buyerCapacity, consent }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Unable to sign this agreement.')
      setSignedAt(typeof result.signedAt === 'string' ? result.signedAt : null)
      setSignedComplete(true)
      void reloadOffers()
      router.refresh()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Unable to sign this agreement.')
    } finally {
      setSigning(false)
    }
  }

  if (isLoading) return (
    <main className="min-h-screen bg-muted/40 px-4 py-8 sm:px-6 sm:py-12">
      <section className="mx-auto w-full max-w-4xl rounded-lg border border-border bg-card p-5 shadow-sm sm:p-8">
        <p className="text-sm text-muted-foreground">Preparing your agreement…</p>
      </section>
    </main>
  )
  if (error || !data) return (
    <main className="min-h-screen bg-muted/40 px-4 py-8 sm:px-6 sm:py-12">
      <section className="mx-auto flex w-full max-w-4xl flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-sm sm:p-8">
        <h1 className="font-display text-2xl font-bold">Agreement unavailable</h1>
        <p className="text-sm text-destructive">{error?.message ?? 'Unable to prepare your agreement.'}</p>
        {draftId
          ? <Button variant="outline" onClick={() => router.push('/properties')}>Back to properties</Button>
          : <Button variant="outline" onClick={() => mutate()}>Try again</Button>}
      </section>
    </main>
  )
  if (signedComplete || data.status === 'completed') return (
    <main className="min-h-screen bg-muted/40 px-4 py-8 sm:px-6 sm:py-12">
      <section className="mx-auto flex w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
        <header className="flex flex-col gap-2 border-b border-border px-5 py-5 sm:px-8">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Signature complete</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Offer Submitted</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">Your signed {agreementName} has been securely saved. The offer is now submitted for review; seller acceptance is a separate step.</p>
        </header>
        {isAssignment ? (
          <AssignmentAgreementDocument
            data={data.contractData}
            legalName={data.typedLegalName ?? legalName}
            agreementDate={data.agreementDate}
            signatureDate={signedAt ?? data.signedAt}
          />
        ) : (
          <PurchaseAgreementDocument
            data={data.contractData}
            legalName={data.typedLegalName ?? legalName}
            buyerCapacity={buyerCapacity}
            onBuyerCapacityChange={setBuyerCapacity}
            agreementDate={data.agreementDate}
            signatureDate={signedAt ?? data.signedAt}
            readOnly
          />
        )}
        <div className="flex flex-wrap gap-3 border-t border-border px-5 py-5 sm:px-8"><Button onClick={() => router.push('/account/offers')}>My Offers</Button><Button variant="outline" onClick={() => router.push('/account/agreements')}>My Agreements</Button></div>
      </section>
    </main>
  )

  return (
    <main className="min-h-screen bg-muted/40 px-4 py-8 sm:px-6 sm:py-12">
      <section className="mx-auto w-full max-w-4xl overflow-hidden rounded-lg border border-border bg-card shadow-sm">
        <header className="flex flex-col gap-2 border-b border-border px-5 py-5 sm:px-8">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{agreementName}</p>
          <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Review Your Offer Agreement</h1>
           <p className="text-sm leading-relaxed text-muted-foreground">
            {isAssignment
              ? 'Review the agreement below. The property, price, earnest money and closing date come from your offer. Sign with your full legal name to submit your offer.'
              : 'Review the agreement below. Available offer and property information is prefilled. Any remaining seller or administrator information is marked as pending completion and does not prevent you from signing.'}
          </p>
        </header>
        <form onSubmit={signAgreement} className="flex flex-col">
{isAssignment
            ? <AssignmentAgreementDocument data={data.contractData} legalName={legalName} agreementDate={data.agreementDate} />
            : <PurchaseAgreementDocument data={data.contractData} legalName={legalName} buyerCapacity={buyerCapacity} onBuyerCapacityChange={setBuyerCapacity} agreementDate={data.agreementDate} />}
          <section aria-labelledby="electronic-signature-title" className="mx-4 mb-4 flex flex-col gap-5 rounded-lg border border-border bg-muted/20 p-5 sm:mx-6 sm:mb-6 sm:p-6">
            <div className="flex items-center gap-2"><FileSignature className="size-5 text-primary" /><h2 id="electronic-signature-title" className="text-lg font-semibold">Electronic Signature</h2></div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="legal-name">Type Your Full Legal Name</Label>
              <Input id="legal-name" autoComplete="name" maxLength={200} value={legalName} onChange={(event) => setLegalName(event.target.value)} required aria-invalid={legalName.length > 0 && !legalNameIsValid} />
              {legalName.length > 0 && !legalNameIsValid && <p className="text-sm text-destructive">Enter your full name, including at least a first and last name.</p>}
            </div>
             {!isAssignment && Boolean(data.contractData.buyer_company) && <p className="text-sm text-muted-foreground">Buyer title or signing capacity is optional and is not required to submit your signature.</p>}
            <label htmlFor="signature-consent" className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed">
              <input id="signature-consent" type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required className="mt-1 size-4 shrink-0 accent-primary" />
              <span>{consentText}</span>
            </label>
            <div className="flex flex-col items-center gap-3 border-t border-border pt-4">
  <div className="flex max-w-2xl flex-col gap-2 text-center">
    {data.status !== 'pending_investor' && (
      <p className="text-sm font-medium text-muted-foreground">
        This agreement is not currently available for signing.
      </p>
    )}
  </div>

  <Button type="submit" size="lg" disabled={!canSign} className="w-full sm:w-auto">
    {signing ? <LoaderCircle className="size-4 animate-spin" /> : null}
    Agree and Sign
  </Button>
</div>
          </section>
        </form>
      </section>
    </main>
  )
}
