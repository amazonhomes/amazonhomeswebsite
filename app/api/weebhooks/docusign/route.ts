import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyDocuSignWebhook } from '@/lib/docusign'

export async function POST(request: Request) {
  const rawBody = await request.text()
  if (rawBody.length > 1_000_000) return NextResponse.json({ error: 'Payload too large.' }, { status: 413 })
  if (!(await verifyDocuSignWebhook(rawBody, request.headers))) return NextResponse.json({ error: 'Invalid signature.' }, { status: 401 })
  let payload: { event?: string; data?: { envelopeId?: string; envelopeSummary?: { status?: string; recipients?: { signers?: Array<{ email?: string; status?: string }> } } } }
  try { payload = JSON.parse(rawBody) } catch { return NextResponse.json({ error: 'Invalid payload.' }, { status: 400 }) }
  const envelopeId = payload.data?.envelopeId
  const status = (payload.data?.envelopeSummary?.status ?? payload.event ?? '').toLowerCase()
  if (!envelopeId) return NextResponse.json({ ok: true })
  const admin = createAdminClient()
  const { data: agreement } = await admin.from('agreements').select('id,status,contract_data').eq('docusign_envelope_id', envelopeId).maybeSingle()
  if (!agreement) return NextResponse.json({ ok: true })
  const now = new Date().toISOString()
  const signers = payload.data?.envelopeSummary?.recipients?.signers ?? []
  const contractData = agreement.contract_data as Record<string, unknown>
  const sellerCompleted = signers.some((signer) => signer.status?.toLowerCase() === 'completed' && signer.email?.toLowerCase() === String(contractData.seller_email ?? '').toLowerCase())
  const buyerCompleted = signers.some((signer) => signer.status?.toLowerCase() === 'completed' && signer.email?.toLowerCase() === String(contractData.buyer_email ?? '').toLowerCase())
  const statusUpdate = status === 'completed' || status === 'envelope-completed'
    ? { status: 'completed', completed_at: now, seller_signed_at: now, investor_signed_at: now, updated_at: now }
    : status === 'declined' || status === 'envelope-declined'
      ? { status: 'declined', updated_at: now }
      : status === 'voided' || status === 'envelope-voided'
        ? { status: 'voided', updated_at: now }
        : buyerCompleted
          ? { status: 'pending_seller', investor_signed_at: now, updated_at: now }
          : sellerCompleted
            ? { seller_signed_at: now, updated_at: now }
            : null
  if (statusUpdate) await admin.from('agreements').update(statusUpdate).eq('id', agreement.id)
  return NextResponse.json({ ok: true })
}