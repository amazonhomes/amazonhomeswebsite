'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { FileSignature, LoaderCircle, RotateCw } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

type Agreement = {
  id: string
  agreement_type: 'purchase' | 'assignment'
  status: string
  signing_method: string
  contract_data: Record<string, string>
  created_at: string
  sent_at: string | null
  investor_signed_at: string | null
  seller_signed_at: string | null
  completed_at: string | null
}

async function fetchAgreements(url: string) {
  const response = await fetch(url)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Unable to load agreements.')
  return result as { agreements: Agreement[] }
}

export function AgreementsPortal() {
  const { data, error, isLoading, mutate } = useSWR('/api/agreements', fetchAgreements, { revalidateOnFocus: true })
  const [signingId, setSigningId] = useState<string | null>(null)

  const startSigning = async (agreement: Agreement) => {
    if (agreement.signing_method === 'built_in') {
      window.location.assign(`/account/agreements/review?agreementId=${encodeURIComponent(agreement.id)}`)
      return
    }
    setSigningId(agreement.id)
    try {
      const response = await fetch(`/api/agreements/${agreement.id}/signing-url`, { method: 'POST' })
      const result = await response.json()
      if (!response.ok || !result.url) throw new Error(result.error ?? 'Unable to open signing session.')
      window.location.assign(result.url)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Unable to open signing session.')
      setSigningId(null)
    }
  }

  const downloadSignedAgreement = async (agreement: Agreement) => {
    setSigningId(agreement.id)
    try {
      const response = await fetch(`/api/agreements/${agreement.id}/download`)
      const result = await response.json()
      if (!response.ok || !result.url) throw new Error(result.error ?? 'Unable to download this agreement.')
      window.location.assign(result.url)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Unable to download this agreement.')
      setSigningId(null)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Your account</p><h1 className="mt-2 font-display text-3xl font-bold tracking-tight">My agreements</h1><p className="mt-2 text-sm text-muted-foreground">Review agreements addressed to your signed-in account, sign purchase offers, and download completed agreements.</p></div>
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border p-4"><h2 className="font-semibold">Agreements</h2><Button variant="ghost" size="icon" aria-label="Refresh agreements" onClick={() => mutate()}><RotateCw className="size-4" /></Button></div>
        {isLoading ? <p className="p-5 text-sm text-muted-foreground">Loading agreements…</p> : error ? <div className="p-5"><p className="text-sm text-destructive">Your agreements could not be loaded.</p><Button className="mt-3" variant="outline" size="sm" onClick={() => mutate()}>Try again</Button></div> : !data?.agreements.length ? <div className="p-10 text-center"><FileSignature className="mx-auto size-9 text-muted-foreground" /><p className="mt-3 font-medium">No agreements are available</p><p className="mt-1 text-sm text-muted-foreground">When an agreement is ready for your review, it will appear here.</p></div> : <div className="divide-y divide-border">{data.agreements.map((agreement) => <article key={agreement.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><h3 className="truncate font-medium">{agreement.contract_data?.property_address || 'Real estate agreement'}</h3><p className="mt-1 text-sm text-muted-foreground">{agreement.agreement_type === 'assignment' ? 'Assignment agreement' : 'Purchase agreement'} · {new Date(agreement.created_at).toLocaleDateString()}</p></div><div className="flex items-center gap-3"><Badge variant={agreement.status === 'completed' ? 'default' : 'secondary'}>{agreement.status.replaceAll('_', ' ')}</Badge>{agreement.status === 'pending_investor' && <Button size="sm" onClick={() => startSigning(agreement)} disabled={signingId !== null}>{signingId === agreement.id && <LoaderCircle className="size-4 animate-spin" />}{agreement.signing_method === 'built_in' ? 'Review agreement' : 'Continue signing'}</Button>}{agreement.status === 'completed' && agreement.signing_method === 'built_in' && <Button size="sm" variant="outline" onClick={() => downloadSignedAgreement(agreement)} disabled={signingId !== null}>{signingId === agreement.id && <LoaderCircle className="size-4 animate-spin" />}Download signed PDF</Button>}</div></article>)}</div>}
      </section>
      <p className="text-xs leading-relaxed text-muted-foreground">Signed purchase agreements are stored privately with an auditable signing record. Legacy agreements continue through their original signing workflow.</p>
    </main>
  )
}
