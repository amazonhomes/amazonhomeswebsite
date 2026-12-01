import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-guard'
import { getDocuSignAuthorizationUrl } from '@/lib/docusign'

export async function POST() {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  try {
    const url = await getDocuSignAuthorizationUrl(guard.ctx)
    return NextResponse.json({ url })
  } catch {
    return NextResponse.json({ error: 'Unable to start DocuSign authorization.' }, { status: 502 })
  }
}