import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in to view your agreements.' }, { status: 401 })
  const { data, error } = await supabase.from('agreements')
    .select('id,agreement_type,status,signing_method,contract_data,created_at,sent_at,investor_signed_at,seller_signed_at,completed_at')
    .eq('recipient_user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) return NextResponse.json({ error: 'Unable to load your agreements.' }, { status: 500 })
  return NextResponse.json({ agreements: data ?? [] })
}
