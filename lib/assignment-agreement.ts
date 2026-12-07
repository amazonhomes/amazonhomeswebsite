import 'server-only'

import { createHash } from 'node:crypto'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import {
  ASSIGNEE_BLOCK_TITLE,
  ASSIGNMENT_BLOCKS,
  ASSIGNMENT_TITLE,
  ASSIGNOR_BLOCK_TITLE,
  ASSIGNOR_NAME,
  SIGNATURE_LABELS,
  assignmentFieldValues,
  assignmentSpecialStipulations,
  assignmentTemplateText,
} from '@/lib/assignment-agreement-content'
import { formatAgreementDate } from '@/lib/purchase-agreement-fields'

export { ASSIGNMENT_AGREEMENT_VERSION } from '@/lib/assignment-agreement-content'

const PAGE_WIDTH = 612
const PAGE_HEIGHT = 792
const MARGIN = 60
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const BODY_SIZE = 10.5
const LINE_HEIGHT = 15
const TEXT_COLOR = rgb(0.08, 0.08, 0.1)
const RULE_COLOR = rgb(0.55, 0.55, 0.58)

type Token = { text: string; bold: boolean }

export async function assignmentAgreementTemplateHash() {
  return createHash('sha256').update(assignmentTemplateText()).digest('hex')
}

/** Standard PDF fonts only encode WinAnsi characters; anything else becomes "?". */
function makeSanitizer(font: PDFFont) {
  const supported = new Set(font.getCharacterSet())
  return (value: string) =>
    Array.from(value.replace(/\r\n?/g, '\n').replace(/[\t\u00a0]/g, ' '))
      .map((char) => (char === '\n' || supported.has(char.codePointAt(0) ?? -1) ? char : '?'))
      .join('')
}

class Layout {
  private page: PDFPage
  private y = 0

  constructor(
    private readonly doc: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly italic: PDFFont,
    private readonly clean: (value: string) => string,
  ) {
    this.page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    this.y = PAGE_HEIGHT - MARGIN
  }

  /** Starts a new page unless `height` points still fit on the current one. */
  ensure(height: number) {
    if (this.y - height >= MARGIN) return
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    this.y = PAGE_HEIGHT - MARGIN
  }

  space(height: number) {
    this.y -= height
  }

  title(value: string) {
    const size = 15
    const width = this.bold.widthOfTextAtSize(value, size)
    this.ensure(size + 20)
    this.page.drawText(value, { x: (PAGE_WIDTH - width) / 2, y: this.y - size, size, font: this.bold, color: TEXT_COLOR })
    this.y -= size + 22
  }

  heading(value: string) {
    this.ensure(LINE_HEIGHT * 3)
    this.y -= 8
    this.page.drawText(this.clean(value), { x: MARGIN, y: this.y - 11, size: 11.5, font: this.bold, color: TEXT_COLOR })
    this.y -= LINE_HEIGHT + 3
  }

  private wrap(tokens: Token[]): Token[][] {
    const lines: Token[][] = []
    let current: Token[] = []
    let width = 0
    const flush = () => {
      if (current.length) lines.push(current)
      current = []
      width = 0
    }
    for (const token of tokens) {
      const font = token.bold ? this.bold : this.regular
      for (const part of token.text.split(/( +)/)) {
        if (!part) continue
        const partWidth = font.widthOfTextAtSize(part, BODY_SIZE)
        if (width + partWidth > CONTENT_WIDTH && width > 0 && part.trim()) flush()
        if (!current.length && !part.trim()) continue
        // A single unbroken word wider than the page (for example a long address) is split by characters.
        if (partWidth > CONTENT_WIDTH) {
          let chunk = ''
          for (const char of Array.from(part)) {
            if (font.widthOfTextAtSize(chunk + char, BODY_SIZE) > CONTENT_WIDTH) {
              current.push({ text: chunk, bold: token.bold })
              flush()
              chunk = ''
            }
            chunk += char
          }
          if (chunk) {
            current.push({ text: chunk, bold: token.bold })
            width += font.widthOfTextAtSize(chunk, BODY_SIZE)
          }
          continue
        }
        current.push({ text: part, bold: token.bold })
        width += partWidth
      }
    }
    flush()
    return lines
  }

  paragraph(tokens: Token[]) {
    const lines = this.wrap(tokens.map((token) => ({ ...token, text: this.clean(token.text) })))
    for (const line of lines) {
      this.ensure(LINE_HEIGHT)
      let x = MARGIN
      for (const token of line) {
        const font = token.bold ? this.bold : this.regular
        this.page.drawText(token.text, { x, y: this.y - BODY_SIZE, size: BODY_SIZE, font, color: TEXT_COLOR })
        x += font.widthOfTextAtSize(token.text, BODY_SIZE)
      }
      this.y -= LINE_HEIGHT
    }
    this.y -= 4
  }

  /** Free-text stipulations keep the investor's own line breaks. */
  stipulations(value: string) {
    if (!value) {
      for (let i = 0; i < 4; i += 1) {
        this.ensure(LINE_HEIGHT + 8)
        this.y -= LINE_HEIGHT + 4
        this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: PAGE_WIDTH - MARGIN, y: this.y }, thickness: 0.5, color: RULE_COLOR })
      }
      this.y -= 6
      return
    }
    for (const paragraph of value.split(/\r?\n/)) {
      if (!paragraph.trim()) {
        this.y -= LINE_HEIGHT / 2
        continue
      }
      this.paragraph([{ text: paragraph, bold: false }])
    }
  }

  signatureBlock(title: string, rows: string[], options: { italicRow?: number }) {
    this.ensure(LINE_HEIGHT + 8 + SIGNATURE_LABELS.length * 28 + 16)
    this.y -= 10
    this.page.drawText(title, { x: MARGIN, y: this.y - 11, size: 11.5, font: this.bold, color: TEXT_COLOR })
    this.y -= LINE_HEIGHT + 12
    const labelWidth = 82
    const ruleEnd = MARGIN + 340
    SIGNATURE_LABELS.forEach((label, index) => {
      const baseline = this.y - 16
      this.page.drawText(label, { x: MARGIN, y: baseline, size: BODY_SIZE, font: this.regular, color: TEXT_COLOR })
      this.page.drawLine({
        start: { x: MARGIN + labelWidth, y: baseline - 3 },
        end: { x: ruleEnd, y: baseline - 3 },
        thickness: 0.5,
        color: RULE_COLOR,
      })
      const value = this.clean(rows[index] ?? '')
      if (value) {
        const italic = options.italicRow === index
        const font = italic ? this.italic : this.regular
        const size = italic ? 13 : BODY_SIZE
        let fitted = value
        while (fitted.length > 1 && font.widthOfTextAtSize(fitted, size) > ruleEnd - MARGIN - labelWidth - 6) fitted = fitted.slice(0, -1)
        this.page.drawText(fitted, { x: MARGIN + labelWidth + 4, y: baseline + 1, size, font, color: TEXT_COLOR })
      }
      this.y -= 28
    })
    this.y -= 6
  }
}

/**
 * Renders the Real Estate Assignment Agreement from the compiled template in
 * `assignment-agreement-content`, so the PDF always matches the on-screen
 * agreement. No file is read at runtime.
 */
export async function generateAssignmentAgreementPdf(
  data: Record<string, unknown>,
  legalSignatureName: string,
  agreementDate: string,
  signatureDate: string,
) {
  const doc = await PDFDocument.create()
  doc.setTitle(ASSIGNMENT_TITLE)
  doc.setProducer('Amazon Homes')
  doc.setCreator('Amazon Homes')
  const [regular, bold, italic] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.HelveticaOblique),
  ])
  const layout = new Layout(doc, regular, bold, italic, makeSanitizer(regular))
  const values = assignmentFieldValues(data, agreementDate)

  layout.title(ASSIGNMENT_TITLE)
  for (const block of ASSIGNMENT_BLOCKS) {
    if (block.kind === 'heading') layout.heading(block.text)
    else if (block.kind === 'stipulations') layout.stipulations(assignmentSpecialStipulations(data))
    else {
      layout.paragraph(
        block.segments.map((segment) =>
          typeof segment === 'string' ? { text: segment, bold: false } : { text: values[segment.field], bold: true },
        ),
      )
    }
  }

  layout.space(8)
  layout.signatureBlock(ASSIGNOR_BLOCK_TITLE, ['', values.assignor || ASSIGNOR_NAME, '', ''], {})
  layout.signatureBlock(
    ASSIGNEE_BLOCK_TITLE,
    [legalSignatureName, values.assignee, legalSignatureName, formatAgreementDate(signatureDate)],
    { italicRow: 0 },
  )

  return Buffer.from(await doc.save())
}