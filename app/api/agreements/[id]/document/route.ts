import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { generatePurchaseAgreementPdf } from '@/lib/purchase-agreement'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in to view this agreement.' }, { status: 401 })
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement.' }, { status: 400 })

  const { data: agreement, error } = await supabase.from('agreements')
    .select('id,status,agreement_type,signing_method,contract_data,recipient_user_id,created_at,investor_signed_at')
    .eq('id', id).eq('recipient_user_id', user.id).maybeSingle()
  if (error || !agreement || agreement.agreement_type !== 'purchase' || agreement.signing_method !== 'built_in') {
    return NextResponse.json({ error: 'Agreement not found.' }, { status: 404 })
  }

  try {
     const pdf = await generatePurchaseAgreementPdf(agreement.contract_data as Record<string, unknown>, undefined, agreement.created_at, agreement.investor_signed_at ?? undefined)
    return new Response(pdf, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="purchase-agreement-${agreement.id}.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return NextResponse.json({ error: 'Unable to generate the agreement preview.' }, { status: 500 })
  }
}