import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-guard'
import { createAdminClient } from '@/lib/supabase/admin'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement.' }, { status: 400 })
  const { data: agreement } = await guard.ctx.supabase.from('agreements').select('id,status,signing_method,storage_path').eq('id', id).maybeSingle()
  if (!agreement || agreement.status !== 'completed' || agreement.signing_method !== 'built_in' || !agreement.storage_path) {
    return NextResponse.json({ error: 'Signed agreement not found.' }, { status: 404 })
  }
  const { data, error } = await createAdminClient().storage.from('signed-agreements').createSignedUrl(agreement.storage_path, 60, {
    download: `signed-purchase-agreement-${agreement.id}.pdf`,
  })
  if (error || !data?.signedUrl) return NextResponse.json({ error: 'Unable to access the signed agreement.' }, { status: 500 })
  return NextResponse.json({ url: data.signedUrl })
}