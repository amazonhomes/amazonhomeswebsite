import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in to download this agreement.' }, { status: 401 })
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement.' }, { status: 400 })
  const { data: agreement } = await supabase.from('agreements').select('id,status,signing_method,storage_path')
    .eq('id', id).eq('recipient_user_id', user.id).maybeSingle()
  if (!agreement || agreement.status !== 'completed' || agreement.signing_method !== 'built_in' || !agreement.storage_path) {
    return NextResponse.json({ error: 'Signed agreement not found.' }, { status: 404 })
  }
  const { data, error } = await createAdminClient().storage.from('signed-agreements').createSignedUrl(agreement.storage_path, 60, {
    download: `signed-purchase-agreement-${agreement.id}.pdf`,
  })
  if (error || !data?.signedUrl) return NextResponse.json({ error: 'Unable to access the signed agreement.' }, { status: 500 })
  return NextResponse.json({ url: data.signedUrl })
}