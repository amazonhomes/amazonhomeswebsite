import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getRecipientSigningUrl } from '@/lib/docusign'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in to review and sign this agreement.' }, { status: 401 })
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement id.' }, { status: 400 })
  const { data: agreement, error } = await supabase.from('agreements')
    .select('id,status,recipient_user_id,recipient_email,contract_data,created_by,docusign_envelope_id')
    .eq('id', id)
    .eq('recipient_user_id', user.id)
    .maybeSingle()
  if (error || !agreement) return NextResponse.json({ error: 'Agreement not found.' }, { status: 404 })
  if (agreement.status !== 'pending_investor' || !agreement.docusign_envelope_id || !agreement.created_by) {
    return NextResponse.json({ error: 'This agreement is not currently available for your signature.' }, { status: 409 })
  }
  if (!user.email || user.email.toLowerCase() !== agreement.recipient_email.toLowerCase()) {
    return NextResponse.json({ error: 'Sign in with the email address invited to this agreement.' }, { status: 403 })
  }
  try {
    const contractData = agreement.contract_data as Record<string, unknown>
    const url = await getRecipientSigningUrl(
      { userId: agreement.created_by },
      { envelopeId: agreement.docusign_envelope_id, recipientUserId: user.id, recipientName: String(contractData.buyer_name ?? user.email), recipientEmail: user.email },
    )
    return NextResponse.json({ url })
  } catch {
    return NextResponse.json({ error: 'Unable to start the DocuSign signing session.' }, { status: 502 })
  }
}