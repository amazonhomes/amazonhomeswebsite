import 'server-only'

import { createHmac, timingSafeEqual } from 'node:crypto'
import { headers } from 'next/headers'
import { getToken, startAuthorization, UserAuthorizationRequiredError } from '@vercel/connect'
import type { AdminContext } from '@/lib/admin-guard'

const CONNECTOR_UID = 'docusign/purchase-and-assignment-agreements'
const SCOPES = ['signature']

type Actor = Pick<AdminContext, 'userId'>

function subject(actor: Actor) {
  return { type: 'user' as const, id: actor.userId, issuer: 'supabase' }
}

async function getOrigin() {
  if (process.env.NODE_ENV !== 'production' && process.env.V0_RUNTIME_URL) return process.env.V0_RUNTIME_URL
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  const requestHeaders = await headers()
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host')
  if (!host) throw new Error('Unable to determine the application origin.')
  return `${requestHeaders.get('x-forwarded-proto') ?? 'https'}://${host}`
}

export async function getDocuSignAuthorizationUrl(actor: Actor) {
  const { url } = await startAuthorization(
    CONNECTOR_UID,
    { subject: subject(actor), scopes: SCOPES },
    { callbackUrl: `${await getOrigin()}/admin/agreements?docusign=connected` },
  )
  return url
}

export class DocuSignAuthorizationNeeded extends Error {
  constructor() {
    super('Reconnect the original signing account to manage this legacy agreement.')
    this.name = 'DocuSignAuthorizationNeeded'
  }
}

async function providerToken(actor: Actor) {
  try {
    return await getToken(CONNECTOR_UID, { subject: subject(actor), scopes: SCOPES })
  } catch (error) {
    if (error instanceof UserAuthorizationRequiredError) throw new DocuSignAuthorizationNeeded()
    throw error
  }
}

async function docusignFetch(actor: Actor, baseUrl: string, path: string, init?: RequestInit) {
  const token = await providerToken(actor)
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`DocuSign request failed (${response.status}).`)
  return response
}

export async function voidAgreementEnvelope(actor: Actor, envelopeId: string) {
  let userInfoResponse: Response
  try {
    userInfoResponse = await docusignFetch(actor, 'https://account.docusign.com', '/oauth/userinfo')
  } catch {
    userInfoResponse = await docusignFetch(actor, 'https://account-d.docusign.com', '/oauth/userinfo')
  }
  const userInfo = (await userInfoResponse.json()) as {
    accounts?: Array<{ account_id: string; base_uri: string; is_default?: boolean }>
  }
  const account = userInfo.accounts?.find((item) => item.is_default) ?? userInfo.accounts?.[0]
  if (!account?.base_uri) throw new Error('No DocuSign account is available for this user.')

  const envelopePath = `/restapi/v2.1/accounts/${encodeURIComponent(account.account_id)}/envelopes/${encodeURIComponent(envelopeId)}`
  const envelopeResponse = await docusignFetch(actor, account.base_uri, envelopePath)
  const envelope = (await envelopeResponse.json()) as { status?: string }
  if (['completed', 'declined', 'voided'].includes(envelope.status?.toLowerCase() ?? '')) return

  await docusignFetch(actor, account.base_uri, envelopePath, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: 'voided',
      voidedReason: 'Agreement deleted by an administrator.',
    }),
  })
}

export async function getRecipientSigningUrl(
  actor: Actor,
  input: { envelopeId: string; recipientUserId: string; recipientName: string; recipientEmail: string },
) {
  const origin = await getOrigin()
  let userInfoResponse: Response
  try {
    userInfoResponse = await docusignFetch(actor, 'https://account.docusign.com', '/oauth/userinfo')
  } catch {
    userInfoResponse = await docusignFetch(actor, 'https://account-d.docusign.com', '/oauth/userinfo')
  }
  const userInfo = (await userInfoResponse.json()) as { accounts?: Array<{ account_id: string; base_uri: string; is_default?: boolean }> }
  const account = userInfo.accounts?.find((item) => item.is_default) ?? userInfo.accounts?.[0]
  if (!account) throw new Error('No DocuSign account is available for this user.')
  const response = await docusignFetch(actor, account.base_uri, `/restapi/v2.1/accounts/${encodeURIComponent(account.account_id)}/envelopes/${encodeURIComponent(input.envelopeId)}/views/recipient`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      returnUrl: `${origin}/account/agreements?returned=1`,
      authenticationMethod: 'email',
      email: input.recipientEmail,
      userName: input.recipientName,
      clientUserId: input.recipientUserId,
    }),
  })
  const result = (await response.json()) as { url?: string }
  if (!result.url) throw new Error('DocuSign did not return a signing link.')
  return result.url
}

export async function verifyDocuSignWebhook(rawBody: string, requestHeaders: Headers) {
  const secret = process.env.DOCUSIGN_CONNECT_HMAC_SECRET
  if (!secret) return false
  const supplied = Array.from(requestHeaders.entries())
    .filter(([name]) => /^x-docusign-signature-\d+$/i.test(name))
    .map(([, value]) => value)
  if (supplied.length === 0) return false
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest()
  return supplied.some((signature) => {
    try {
      const candidate = Buffer.from(signature.trim(), 'base64')
      return candidate.length === expected.length && timingSafeEqual(candidate, expected)
    } catch {
      return false
    }
  })
}

export function isAuthorizationNeeded(error: unknown) {
  return error instanceof DocuSignAuthorizationNeeded
}
