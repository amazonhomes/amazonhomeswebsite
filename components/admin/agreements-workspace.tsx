'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { FileSignature, LoaderCircle, Plus, RotateCw, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useStore } from '@/lib/store'
import { useConfirm } from '@/components/confirm-dialog'

type Agreement = {
  id: string
  offer_id: string | null
  agreement_type: 'purchase' | 'assignment'
  status: string
  contract_data: Record<string, string>
  created_at: string
  sent_at: string | null
  docusign_envelope_id: string | null
  signing_method: string
  signature: null | { typed_legal_name: string; investor_email: string; signed_at: string; agreement_version: string; template_sha256: string; document_sha256: string }
}

const fetcher = async (url: string) => {
  const response = await fetch(url, { credentials: 'same-origin' })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Request failed.')
  return result
}

const FIELDS = [
  ['seller_name', 'Seller name'], ['seller_email', 'Seller email'],
  ['buyer_name', 'Buyer / assignee name'], ['buyer_email', 'Buyer / assignee email'],
  ['property_address', 'Property address'], ['legal_description', 'Legal description'],
  ['purchase_price', 'Purchase price ($)'], ['deposit', 'Earnest money deposit ($)'],
  ['deposit_holder', 'Deposit holder'], ['closing_date', 'Closing date'],
  ['inspection_days', 'Inspection period (days)'], ['title_company', 'Title company'],
] as const

function statusLabel(status: string) {
  return status.replaceAll('_', ' ')
}

export function AgreementsWorkspace() {
  const { offers, properties, forgetOffer } = useStore()
  const { data, error, isLoading, mutate } = useSWR<{ agreements: Agreement[] }>('/api/admin/agreements', fetcher, { revalidateOnFocus: false })
  const [selectedOffer, setSelectedOffer] = useState('')
  const [agreementType, setAgreementType] = useState<'purchase' | 'assignment'>('purchase')
  const [draftId, setDraftId] = useState<string | null>(null)
  const [draftData, setDraftData] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [authorizing, setAuthorizing] = useState(false)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const { confirm, dialog: confirmDialog } = useConfirm()
  const propertyById = useMemo(() => Object.fromEntries(properties.map((property) => [property.id, property])), [properties])
  const acceptedOffers = offers.filter((offer) => offer.status === 'accepted')
  const completedPurchaseOfferIds = new Set(data?.agreements.filter((agreement) => agreement.agreement_type === 'purchase' && agreement.status === 'completed').map((agreement) => agreement.offer_id).filter((id): id is string => Boolean(id)))
  const activeDraft = data?.agreements.find((agreement) => agreement.id === draftId && (agreement.status === 'draft' || (agreement.status === 'pending_investor' && agreement.agreement_type === 'purchase' && agreement.signing_method === 'built_in')))
  const isRevisionDraft = typeof activeDraft?.contract_data?._revision_of === 'string'
  const hasActiveLegacyEnvelope = data?.agreements.some((agreement) =>
    Boolean(agreement.docusign_envelope_id) && !['completed', 'declined', 'voided'].includes(agreement.status),
  ) ?? false

  const createDraft = async () => {
    if (!selectedOffer) return toast.error('Select an accepted offer first.')
    setBusy(true)
    try {
      const response = await fetch('/api/admin/agreements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offerId: selectedOffer, agreementType }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Could not create draft.')
      await mutate()
      setDraftId(result.agreement.id)
      setDraftData(result.agreement.contract_data ?? {})
      toast.success('Agreement draft created. Review all terms before publishing.')
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not create draft.') }
    finally { setBusy(false) }
  }

  const saveDraft = async () => {
    if (!draftId) return
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/agreements/${draftId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contractData: draftData }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Could not save draft.')
      await mutate()
      toast.success(activeDraft?.status === 'pending_investor' ? 'Agreement fields saved.' : 'Draft saved.')
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not save draft.') }
    finally { setBusy(false) }
  }

  const createRevision = async (agreementId: string) => {
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/agreements/${agreementId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'revise' }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Could not create a revised agreement.')
      await mutate()
      setDraftId(result.agreement.id)
      setDraftData(result.agreement.contract_data ?? {})
      toast.success('A separate revised draft was created. The original signed agreement remains unchanged.')
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not create a revised agreement.') }
    finally { setBusy(false) }
  }

  const sendDraft = async () => {
    if (!draftId || activeDraft?.status !== 'draft') return
    setBusy(true)
    try {
      const saved = await fetch(`/api/admin/agreements/${draftId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contractData: draftData }) })
      const savedResult = await saved.json()
      if (!saved.ok) throw new Error(savedResult.error ?? 'Could not save draft.')
      const response = await fetch(`/api/admin/agreements/${draftId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send' }) })
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error ?? 'Could not publish agreement for signing.')
      } else {
        toast.success('Agreement published for built-in signing.')
        setDraftId(null)
        await mutate()
      }
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not send agreement.') }
    finally { setBusy(false) }
  }

  const downloadSignedAgreement = async (agreementId: string) => {
    setDownloadingId(agreementId)
    try {
      const response = await fetch(`/api/admin/agreements/${agreementId}/document`)
      const result = await response.json()
      if (!response.ok || !result.url) throw new Error(result.error ?? 'Unable to access the signed agreement.')
      window.location.assign(result.url)
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Unable to access the signed agreement.') }
    finally { setDownloadingId(null) }
  }

  const confirmDeleteAgreement = (agreement: Agreement) =>
    void confirm({
      title: 'Delete agreement?',
      description:
        'This permanently deletes this agreement, its signature records, any signed PDF stored in the app, and the offer it is linked to. Any active legacy signing envelope will be voided first; copies already completed with the legacy provider remain there. This cannot be undone.',
      confirmLabel: 'Delete agreement',
      destructive: true,
      onConfirm: async () => {
        setDeletingId(agreement.id)
        try {
          const response = await fetch(`/api/admin/agreements/${agreement.id}`, { method: 'DELETE' })
          const result = await response.json()
          if (!response.ok) {
            if (result.code === 'DOCUSIGN_AUTH_REQUIRED') {
              toast.error('Reconnect legacy signing before deleting an agreement with an active envelope.')
            } else {
              toast.error(result.error ?? 'Unable to delete this agreement.')
            }
            return false
          }
          if (draftId === agreement.id) setDraftId(null)
          if (result.deletedOfferId) forgetOffer(result.deletedOfferId)
          await mutate()
          if (result.storageCleanupPending) {
            toast.warning('Agreement deleted, but its stored PDF could not be removed. Contact support for cleanup.')
          } else {
            toast.success(result.deletedOfferId ? 'Agreement and linked offer deleted.' : 'Agreement deleted.')
          }
          return true
        } catch (cause) {
          toast.error(cause instanceof Error ? cause.message : 'Unable to delete this agreement.')
          return false
        } finally {
          setDeletingId(null)
        }
      },
    })

  const authorize = async () => {
    const popup = window.open('about:blank', '_blank')
    setAuthorizing(true)
    try {
      const response = await fetch('/api/admin/docusign/authorize', { method: 'POST' })
      const result = await response.json()
      if (!response.ok || !result.url) throw new Error(result.error ?? 'Could not start DocuSign authorization.')
      if (window.self !== window.top) {
        if (popup) popup.location.href = result.url
        else window.open(result.url, '_blank', 'noopener,noreferrer')
      } else window.location.href = result.url
    } catch (cause) {
      popup?.close()
      toast.error(cause instanceof Error ? cause.message : 'Could not authorize DocuSign.')
    } finally { setAuthorizing(false) }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Agreements</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Prepare purchase agreements for built-in signing. Assignment agreements remain manual drafts, and existing legacy envelopes can still be managed.</p>
        </div>
        {hasActiveLegacyEnvelope && <Button variant="outline" onClick={authorize} disabled={authorizing}>
          {authorizing ? <LoaderCircle className="size-4 animate-spin" /> : <FileSignature className="size-4" />}
          Reconnect legacy signing
        </Button>}
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">Prepare an agreement</h2>
        <p className="mt-1 text-sm text-muted-foreground">Only accepted offers are eligible. Review seller details and every contract term before publishing a purchase agreement. Assignment agreements stay manual.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end">
          <div className="grid gap-2">
            <Label htmlFor="agreement-offer">Accepted offer</Label>
            <Select value={selectedOffer} onValueChange={(value) => setSelectedOffer(value ?? '')}>
              <SelectTrigger id="agreement-offer"><SelectValue placeholder="Choose an offer" /></SelectTrigger>
              <SelectContent>
                {acceptedOffers.map((offer) => <SelectItem key={offer.id} value={offer.id}>{propertyById[offer.propertyId]?.address ?? 'Property'} · {offer.name} · ${offer.amount.toLocaleString()}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="agreement-type">Agreement type</Label>
            <Select value={agreementType} onValueChange={(value) => setAgreementType((value ?? 'purchase') as 'purchase' | 'assignment')}>
              <SelectTrigger id="agreement-type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="purchase">Purchase agreement</SelectItem><SelectItem value="assignment" disabled={!completedPurchaseOfferIds.has(selectedOffer)}>Assignment agreement · after purchase signing</SelectItem></SelectContent>
            </Select>
          </div>
          <Button onClick={createDraft} disabled={busy || !selectedOffer}><Plus className="size-4" />Create draft</Button>
        </div>
      </section>

      {activeDraft && (
        <section className="rounded-xl border border-primary/30 bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="font-semibold">{isRevisionDraft ? 'Complete revised agreement' : activeDraft.status === 'draft' ? 'Review draft' : 'Complete investor agreement'}</h2><p className="mt-1 text-sm text-muted-foreground">{isRevisionDraft ? 'This separate revision is based on the original signed purchase agreement. Complete the remaining fields, then publish it for built-in investor signing. The original signed PDF and signature record are preserved.' : activeDraft.status === 'draft' && activeDraft.agreement_type === 'assignment' ? 'Check names, emails, legal description, amount, dates, and every term. Assignment agreements remain manual drafts and are not sent for online signing.' : activeDraft.status === 'draft' ? 'Check names, emails, legal description, amount, dates, and every term. Publish to make this purchase agreement available for built-in investor signing. The generated document is not legal advice.' : 'Complete administrator-managed details. This does not block the investor from signing the current agreement.'}</p></div>
            <Button variant="ghost" size="sm" onClick={() => setDraftId(null)}>Close</Button>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FIELDS.map(([key, label]) => <div key={key} className="grid gap-2"><Label htmlFor={`agreement-${key}`}>{label}</Label><Input id={`agreement-${key}`} type={key.endsWith('_email') ? 'email' : key === 'closing_date' ? 'date' : key === 'inspection_days' ? 'number' : 'text'} min={key === 'inspection_days' ? 0 : undefined} step={key === 'inspection_days' ? 1 : undefined} value={draftData[key] ?? ''} onChange={(event) => setDraftData((current) => ({ ...current, [key]: event.target.value }))} maxLength={1000} /></div>)}
            <div className="grid gap-2 sm:col-span-2 lg:col-span-3"><Label htmlFor="agreement-additional-terms">Additional terms</Label><Textarea id="agreement-additional-terms" value={draftData.additional_terms ?? ''} onChange={(event) => setDraftData((current) => ({ ...current, additional_terms: event.target.value }))} rows={4} maxLength={1000} /></div>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">{activeDraft.status === 'draft' && activeDraft.agreement_type === 'assignment' && <p className="mr-auto text-sm text-muted-foreground">Assignment agreements remain manual drafts.</p>}<Button variant="outline" onClick={saveDraft} disabled={busy}>{activeDraft.status === 'draft' ? 'Save draft' : 'Save agreement fields'}</Button>{activeDraft.status === 'draft' && activeDraft.agreement_type === 'purchase' && <Button onClick={sendDraft} disabled={busy}><Send className="size-4" />Save and publish for signing</Button>}</div>
        </section>
      )}

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border p-4"><div><h2 className="font-semibold">Agreement history</h2><p className="text-sm text-muted-foreground">Drafts, legacy envelopes, and signing status.</p></div><Button variant="ghost" size="icon" aria-label="Refresh agreements" onClick={() => mutate()}><RotateCw className="size-4" /></Button></div>
        {isLoading ? <p className="p-5 text-sm text-muted-foreground">Loading agreements…</p> : error ? <p className="p-5 text-sm text-destructive">Agreements could not be loaded.</p> : !data?.agreements.length ? <div className="p-8 text-center"><FileSignature className="mx-auto size-8 text-muted-foreground" /><p className="mt-3 text-sm font-medium">No agreements yet</p><p className="mt-1 text-sm text-muted-foreground">Create a draft above from an accepted offer.</p></div> : <div className="divide-y divide-border">{data.agreements.map((agreement) => <div key={agreement.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="font-medium">{agreement.contract_data?.property_address || 'Agreement draft'}</p><p className="mt-1 text-sm text-muted-foreground">{agreement.agreement_type === 'assignment' ? 'Assignment agreement' : 'Purchase agreement'} · {agreement.contract_data?.buyer_name || agreement.contract_data?.buyer_email || 'Buyer not set'} · {new Date(agreement.created_at).toLocaleDateString()}</p>{agreement.docusign_envelope_id && <p className="mt-1 truncate text-xs text-muted-foreground">Envelope {agreement.docusign_envelope_id}</p>}{agreement.signature && <div className="mt-2 space-y-1 text-xs text-muted-foreground"><p>Electronically signed by {agreement.signature.typed_legal_name} ({agreement.signature.investor_email}) · {new Date(agreement.signature.signed_at).toLocaleString()}</p><p className="break-all">Document SHA-256: {agreement.signature.document_sha256}</p><p className="break-all">Template SHA-256: {agreement.signature.template_sha256}</p><p>Template version: {agreement.signature.agreement_version}</p></div>}</div><div className="flex flex-wrap items-center gap-2"><Badge variant={agreement.status === 'completed' ? 'default' : 'secondary'}>{statusLabel(agreement.status)}</Badge>{(agreement.status === 'draft' || (agreement.status === 'pending_investor' && agreement.agreement_type === 'purchase' && agreement.signing_method === 'built_in')) && <Button size="sm" variant="outline" onClick={() => { setDraftId(agreement.id); setDraftData(agreement.contract_data ?? {}) }}>{agreement.status === 'draft' ? 'Edit draft' : 'Complete agreement'}</Button>}{agreement.status === 'completed' && agreement.agreement_type === 'purchase' && agreement.signing_method === 'built_in' && <Button size="sm" variant="outline" onClick={() => createRevision(agreement.id)} disabled={busy}>Create revised version</Button>}{agreement.signature && <Button size="sm" variant="outline" onClick={() => downloadSignedAgreement(agreement.id)} disabled={downloadingId !== null}>{downloadingId === agreement.id && <LoaderCircle className="size-4 animate-spin" />}Signed PDF</Button>}<Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => confirmDeleteAgreement(agreement)} disabled={deletingId !== null} aria-label={`Delete agreement for ${agreement.contract_data?.buyer_name || agreement.contract_data?.buyer_email || 'buyer'}`}>{deletingId === agreement.id ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}Delete</Button></div></div>)}</div>}
      </section>
      <p className="text-xs leading-relaxed text-muted-foreground">Review generated agreements with a qualified Michigan real-estate attorney before use. Built-in purchase signatures are stored privately with an auditable record; legacy envelope status updates still rely on the existing signed webhook configuration.</p>
      {confirmDialog}
    </div>
  )
}
