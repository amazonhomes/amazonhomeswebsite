'use client'

import {
  ASSIGNEE_BLOCK_TITLE,
  ASSIGNMENT_BLOCKS,
  ASSIGNMENT_TITLE,
  ASSIGNOR_BLOCK_TITLE,
  SIGNATURE_LABELS,
  assignmentFieldValues,
  assignmentSpecialStipulations,
} from '@/lib/assignment-agreement-content'
import { formatAgreementDate } from '@/lib/purchase-agreement-fields'

type ContractData = Record<string, unknown>

function FilledValue({ children }: { children: string }) {
  return (
    <span className="inline-block min-w-16 break-words border-b border-dotted border-foreground/50 px-1 font-semibold">
      {children || <span aria-hidden="true">&nbsp;</span>}
    </span>
  )
}

function SignatureLine({ label, children, italic }: { label: string; children?: React.ReactNode; italic?: boolean }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-end gap-2">
      <dt>{label}</dt>
      <dd className={`min-h-7 break-words border-b border-dotted border-foreground/40 pb-0.5 ${italic ? 'font-display text-lg italic' : ''}`}>
        {children || <span aria-hidden="true">&nbsp;</span>}
      </dd>
    </div>
  )
}

export function AssignmentAgreementDocument({
  data,
  legalName,
  agreementDate,
  signatureDate,
}: {
  data: ContractData
  legalName: string
  agreementDate?: string | null
  signatureDate?: string | null
}) {
  const values = assignmentFieldValues(data, agreementDate)
  const stipulations = assignmentSpecialStipulations(data)
  const signedDate = signatureDate ? formatAgreementDate(signatureDate) : ''
  const typedName = legalName.trim()

  return (
    <article aria-labelledby="assignment-agreement-title" className="overflow-hidden border-0 bg-card shadow-none">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-5 py-7 sm:px-10 sm:py-10">
        <header className="border-b border-border pb-5 text-center">
          <h1 id="assignment-agreement-title" className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
            {ASSIGNMENT_TITLE}
          </h1>
        </header>

        {ASSIGNMENT_BLOCKS.map((block, index) => {
          if (block.kind === 'heading') {
            return (
              <h2 key={index} className="mt-3 border-t border-border pt-5 text-base font-bold">
                {block.text}
              </h2>
            )
          }
          if (block.kind === 'stipulations') {
            return (
              <p key={index} className="min-h-20 whitespace-pre-wrap break-words border-b border-dotted border-foreground/40 pb-2 text-sm leading-7">
                {stipulations}
              </p>
            )
          }
          return (
            <p key={index} className="whitespace-pre-wrap text-sm leading-7">
              {block.segments.map((segment, segmentIndex) =>
                typeof segment === 'string' ? (
                  <span key={segmentIndex}>{segment}</span>
                ) : (
                  <FilledValue key={segmentIndex}>{values[segment.field]}</FilledValue>
                ),
              )}
            </p>
          )
        })}

        <section aria-label="Agreement signatures" className="mt-4 grid gap-8 border-t border-border pt-6 sm:grid-cols-2">
          <div className="flex flex-col gap-3 text-sm">
            <h2 className="font-bold">{ASSIGNOR_BLOCK_TITLE}</h2>
            <dl className="flex flex-col gap-3">
              <SignatureLine label={SIGNATURE_LABELS[0]} />
              <SignatureLine label={SIGNATURE_LABELS[1]}>{values.assignor}</SignatureLine>
              <SignatureLine label={SIGNATURE_LABELS[2]} />
              <SignatureLine label={SIGNATURE_LABELS[3]} />
            </dl>
          </div>
          <div className="flex flex-col gap-3 text-sm">
            <h2 className="font-bold">{ASSIGNEE_BLOCK_TITLE}</h2>
            <dl className="flex flex-col gap-3">
              <SignatureLine label={SIGNATURE_LABELS[0]} italic>{typedName}</SignatureLine>
              <SignatureLine label={SIGNATURE_LABELS[1]}>{values.assignee}</SignatureLine>
              <SignatureLine label={SIGNATURE_LABELS[2]}>{typedName}</SignatureLine>
              <SignatureLine label={SIGNATURE_LABELS[3]}>
                {signedDate || <span className="text-muted-foreground">Awaiting investor signature</span>}
              </SignatureLine>
            </dl>
          </div>
        </section>
      </div>
    </article>
  )
}