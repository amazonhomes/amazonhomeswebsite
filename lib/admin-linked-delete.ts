import { NextResponse } from 'next/server'
import type { AdminContext } from '@/lib/admin-guard'
import { isAuthorizationNeeded, voidAgreementEnvelope } from '@/lib/docusign'
import { createAdminClient } from '@/lib/supabase/admin'

const TERMINAL_STATUSES = ['completed', 'declined', 'voided']

/**
 * Voids any still-active DocuSign envelope before its agreement is deleted, so
 * a deleted record can never be signed externally. Returns an error response
 * when voiding fails (nothing has been deleted yet), or null when it is safe
 * to continue.
 */
export async function voidActiveEnvelopes(
  ctx: AdminContext,
  agreements: { id: string; status: string; docusign_envelope_id: string | null }[],
): Promise<NextResponse | null> {
  for (const agreement of agreements) {
    if (!agreement.docusign_envelope_id || TERMINAL_STATUSES.includes(agreement.status)) continue
    try {
      await voidAgreementEnvelope({ userId: ctx.userId }, agreement.docusign_envelope_id)
    } catch (cause) {
      if (isAuthorizationNeeded(cause)) {
        return NextResponse.json(
          { error: 'Authorize DocuSign before deleting this active agreement.', code: 'DOCUSIGN_AUTH_REQUIRED' },
          { status: 409 },
        )
      }
      console.error('[admin/delete] DocuSign void failed', {
        id: agreement.id,
        message: cause instanceof Error ? cause.message : 'Unknown error',
      })
      return NextResponse.json(
        { error: 'Unable to void the active DocuSign envelope. Nothing was deleted.' },
        { status: 502 },
      )
    }
  }
  return null
}

export type LinkedDeleteResult = { agreement_ids: string[]; storage_paths: string[] }

/** Removes signed PDFs after the database rows are gone. Returns true if cleanup still needs a retry. */
export async function removeSignedPdfs(paths: string[], context: string): Promise<boolean> {
  if (!paths.length) return false
  try {
    const { error } = await createAdminClient().storage.from('signed-agreements').remove(paths)
    if (error) throw error
    return false
  } catch (cause) {
    console.error('[admin/delete] signed PDF cleanup failed', {
      context,
      count: paths.length,
      message: cause instanceof Error ? cause.message : 'Unknown error',
    })
    return true
  }
}