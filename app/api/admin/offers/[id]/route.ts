import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-guard'
import { checkRateLimit } from '@/lib/rate-limit'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * DELETE /api/admin/offers/[id] — permanently delete ONE offer.
 *
 * `requireAdmin()` verifies the session role and aal2 MFA; the database RPC
 * repeats those checks and atomically deletes only eligible pending unsigned
 * built-in purchase agreements before deleting the offer. No service-role key
 * is used. Signed, stored, external, or otherwise ineligible agreements block
 * deletion and remain intact.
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

  const { data: deletedAgreements, error } = await ctx.supabase.rpc(
    'admin_delete_offer_with_unsigned_agreements',
    { p_offer_id: id },
  )

  if (error) {
    console.error('[admin/offers] delete failed', { id, code: error.code, message: error.message })
    if (error.code === 'P0002') {
      return NextResponse.json({ error: 'This offer no longer exists.' }, { status: 404 })
    }
    if (error.code === 'P0001') {
      return NextResponse.json(
        {
          error:
            'This offer has an agreement that cannot be deleted automatically. No records were changed.',
        },
        { status: 409 },
      )
    }
    if (error.code === '42501') {
      return NextResponse.json(
        { error: 'Admin access with two-factor verification is required.' },
        { status: 403 },
      )
    }
    return NextResponse.json({ error: 'Unable to delete this offer.' }, { status: 500 })
  }

  return NextResponse.json({ ok: true, deletedAgreements })
}
