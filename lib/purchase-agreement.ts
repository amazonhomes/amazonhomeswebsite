import 'server-only'

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { formatAgreementDate } from '@/lib/purchase-agreement-fields'
import { PURCHASE_AGREEMENT_TEMPLATE_BASE64 } from '@/lib/purchase-agreement-template'

export const PURCHASE_AGREEMENT_VERSION = 'purchase-agreement-v1'

export type PurchaseAgreementData = Record<string, unknown>

function text(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 1000) : ''
}

function currency(value: unknown) {
  const raw = text(value)
  const normalized = raw.replace(/^\$/, '').replaceAll(',', '')
  const amount = Number(normalized)
  return raw && Number.isFinite(amount) ? amount.toLocaleString('en-US', { maximumFractionDigits: 2 }) : raw
}

async function sourceTemplate() {
  try {
    return await readFile(join(process.cwd(), 'data/Purchase-Agreement.pdf'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return Buffer.from(PURCHASE_AGREEMENT_TEMPLATE_BASE64, 'base64')
  }
}

export async function purchaseAgreementTemplateHash() {
  return createHash('sha256').update(await sourceTemplate()).digest('hex')
}

export async function generatePurchaseAgreementPdf(data: PurchaseAgreementData, legalSignatureName?: string, agreementDate?: string, signatureDate?: string) {
  const source = await sourceTemplate()
  const document = await PDFDocument.load(source)
  const pages = document.getPages()
  const fields = document.getForm().getFields()
  const pendingAdminValue = 'PENDING ADMIN COMPLETION'
  const targets = [
    [0, 383, 661, agreementDate ? formatAgreementDate(agreementDate) : ''],
    [0, 115, 619, text(data.seller_name) || pendingAdminValue], [0, 116, 596, text(data.buyer_name) || pendingAdminValue],
    [0, 222, 571, text(data.property_address) || pendingAdminValue], [0, 176, 536, text(data.legal_description) || pendingAdminValue],
    [0, 341, 475, currency(data.purchase_price) || pendingAdminValue], [0, 215, 450, currency(data.deposit) || pendingAdminValue],
    [0, 350, 451, text(data.deposit_holder) || pendingAdminValue], [0, 289, 406, text(data.closing_date) || pendingAdminValue],
    [0, 227, 371, text(data.title_company) || pendingAdminValue], [0, 161, 354, text(data.inspection_days) || pendingAdminValue],
    [1, 72, 397, text(data.additional_terms)], [1, 109, 246, text(data.seller_name) || pendingAdminValue],
    [1, 99, 115, text(legalSignatureName ?? data.buyer_name)],
    [1, 107, 98, text(data.buyer_capacity)],
  ] as const

  for (const [pageIndex, x, y, value] of targets) {
    const pageRef = pages[pageIndex]?.ref.toString()
    const field = fields.find((candidate) => {
      const widget = candidate.acroField.getWidgets()[0]
      const rect = widget.getRectangle()
      return widget.P()?.toString() === pageRef && Math.abs(rect.x - x) < 2 && Math.abs(rect.y - y) < 2
    })
    const textField = field as unknown as { setText?: (value: string) => void }
    if (value && typeof textField?.setText === 'function') textField.setText(value)
  }

  const font = await document.embedFont(StandardFonts.Helvetica)
  document.getForm().updateFieldAppearances(font)
  if (signatureDate) {
    // The uploaded template's buyer signature date is printed, not a fillable form field.
    pages[1]?.drawText(formatAgreementDate(signatureDate), { x: 107, y: 80, size: 10, font })
    document.getForm().flatten()
  }
  return document.save()
}
