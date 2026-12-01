import { NextResponse } from 'next/server'
import { requireAdmin, writeAudit } from '@/lib/admin-guard'
import { checkRateLimit } from '@/lib/rate-limit'
import {
  removeSignedPdfs,
  voidActiveEnvelopes,
  type LinkedDeleteResult,
} from '@/lib/admin-linked-delete'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * DELETE /api/admin/offers/[id] — permanently delete ONE offer together with
 * every purchase agreement linked to it (including signed ones), their
 * signature records, and their stored PDFs.
 *
 * `requireAdmin()` verifies the session role and aal2 MFA; the database RPC
 * repeats those checks and deletes the offer, agreements and signatures in a
 * single transaction, so a failure leaves everything intact. Active DocuSign
 * envelopes are voided first. Signed PDFs are removed from storage only after
 * the database commit. No service-role key is used for the database delete.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  const { ctx } = guard
  const { id } = await params

  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Invalid offer id.' }, { status: 400 })
  }

  const rl = await checkRateLimit('adminDelete', `offer-delete:${ctx.userId}`)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many attempts. Please try again later.' }, { status: 429 })
  }

  const { data: linked, error: loadError } = await ctx.supabase
    .from('agreements')
    .select('id,status,docusign_envelope_id')
    .eq('offer_id', id)
    .eq('agreement_type', 'purchase')
  if (loadError) {
    return NextResponse.json({ error: 'Unable to load this offer.' }, { status: 500 })
  }

  const voidFailure = await voidActiveEnvelopes(ctx, linked ?? [])
  if (voidFailure) return voidFailure

  const { data, error } = await ctx.supabase.rpc('admin_delete_offer_cascade', { p_offer_id: id })

  if (error) {
    console.error('[admin/offers] delete failed', { id, code: error.code, message: error.message })
    if (error.code === 'P0002') {
      return NextResponse.json({ error: 'This offer no longer exists.' }, { status: 404 })
    }
    if (error.code === '42501') {
      return NextResponse.json(
        { error: 'Admin access with two-factor verification is required.' },
        { status: 403 },
      )
    }
    return NextResponse.json({ error: 'Unable to delete this offer.' }, { status: 500 })
  }

  const result = (data ?? { agreement_ids: [], storage_paths: [] }) as LinkedDeleteResult

  await Promise.all([
    writeAudit({ actorId: ctx.userId, actorRole: 'admin', action: 'DELETE_OFFER', recordId: id, status: 'success', table: 'offers' }),
    ...result.agreement_ids.map((agreementId) =>
      writeAudit({ actorId: ctx.userId, actorRole: 'admin', action: 'DELETE_AGREEMENT', recordId: agreementId, status: 'success', table: 'agreements' }),
    ),
  ])

  const storageCleanupPending = await removeSignedPdfs(result.storage_paths, `offer:${id}`)

  return NextResponse.json({
    ok: true,
    deletedAgreements: result.agreement_ids.length,
    deletedAgreementIds: result.agreement_ids,
    storageCleanupPending,
  })
}
