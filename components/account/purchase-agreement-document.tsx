'use client'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatAgreementDate, getMissingPurchaseAgreementFields } from '@/lib/purchase-agreement-fields'

type ContractData = Record<string, unknown>

function value(data: ContractData, key: string) {
  const fieldValue = data[key]
  return typeof fieldValue === 'string' ? fieldValue.trim() : ''
}

function currencyValue(data: ContractData, key: string) {
  const raw = value(data, key)
  const normalized = raw.replace(/^\$/, '').replaceAll(',', '')
  const amount = Number(normalized)
  return raw && Number.isFinite(amount)
    ? amount.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : raw
}

function DocumentField({ data, label, name, owner }: { data: ContractData; label: string; name: string; owner?: string }) {
  const content = value(data, name)
  return (
    <div className="min-w-0 py-1.5">
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 min-h-7 break-words border-b border-dotted border-foreground/40 pb-1 text-sm font-bold leading-6">
        {content || <span aria-hidden="true">&nbsp;</span>}
      </dd>
      {!content && owner && <p className="mt-1 text-xs text-muted-foreground">Needs completion by {owner}.</p>}
    </div>
  )
}

function ContractField({ data, name, label, owner }: { data: ContractData; name: string; label: string; owner?: string }) {
  return <DocumentField data={data} label={label} name={name} owner={owner} />
}

export function PurchaseAgreementDocument({
  data,
  legalName,
  buyerCapacity,
  onBuyerCapacityChange,
  agreementDate,
  signatureDate,
  readOnly = false,
}: {
  data: ContractData
  legalName: string
  buyerCapacity: string
  onBuyerCapacityChange: (value: string) => void
  agreementDate?: string | null
  signatureDate?: string | null
  readOnly?: boolean
}) {
  const missingFields = getMissingPurchaseAgreementFields(data)
  const formattedAgreementDate = agreementDate ? formatAgreementDate(agreementDate) : ''
  const formattedSignatureDate = signatureDate ? formatAgreementDate(signatureDate) : ''
  const hasCompanyBuyer = Boolean(value(data, 'buyer_company'))
  const fieldOwners: Record<string, string> = Object.fromEntries(
    missingFields.map((field) => [field.key, field.owner]),
  )

  return (
    <article aria-labelledby="purchase-agreement-title" className="overflow-hidden border-0 bg-card shadow-none">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-7 px-5 py-7 sm:px-10 sm:py-10">
        <header className="border-b border-border pb-5 text-center">
          <h1 id="purchase-agreement-title" className="font-display text-2xl font-bold tracking-tight sm:text-3xl">PURCHASE AGREEMENT</h1>
          <p className="mt-1 text-sm font-medium tracking-wide">FOR REAL PROPERTY IN THE STATE OF MICHIGAN</p>
        </header>

        <section aria-label="Agreement parties and property" className="flex flex-col gap-3 text-sm leading-7">
          <p>This Purchase Agreement (&quot;Agreement&quot;) is entered into on <span className="inline-block min-w-36 border-b border-dotted border-foreground/50 px-1 text-center text-sm" aria-label={formattedAgreementDate ? `Agreement date: ${formattedAgreementDate}` : 'Agreement date unavailable'}>{formattedAgreementDate}</span> by and between:</p>
          <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
            <ContractField data={data} name="seller_name" label="Seller" owner={fieldOwners.seller_name} />
            <ContractField data={data} name="buyer_name" label="Buyer" owner={fieldOwners.buyer_name} />
            <div className="sm:col-span-2"><ContractField data={data} name="property_address" label="Subject Property Address" owner={fieldOwners.property_address} /></div>
            <div className="sm:col-span-2"><ContractField data={data} name="legal_description" label="Legal Description" owner={fieldOwners.legal_description} /></div>
          </dl>
          <p>The parties hereby agree to the following terms and conditions:</p>
        </section>

        <section aria-labelledby="purchase-price-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="purchase-price-heading" className="text-base font-bold">1. PURCHASE PRICE &amp; DEPOSIT</h2>
          <p className="text-sm leading-7">The total purchase price for the property shall be: $ <span className="inline-block min-w-40 border-b border-dotted border-foreground/50 px-1 font-bold">
  {currencyValue(data, 'purchase_price')}
</span></p>
          <p className="text-sm leading-7">Earnest Money Deposit: $ <span className="inline-block min-w-32 border-b border-dotted border-foreground/50 px-1 font-bold">
  {currencyValue(data, 'deposit')}
</span> to be held by <span className="inline-block min-w-40 border-b border-dotted border-foreground/50 px-1 font-bold">
  {value(data, 'deposit_holder')}
</span></p>
          {(!value(data, 'deposit') || !value(data, 'deposit_holder')) && <p className="text-xs text-muted-foreground">Deposit amount and holder are pending administrator completion.</p>}
        </section>

        <section aria-labelledby="closing-date-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="closing-date-heading" className="text-base font-bold">2. CLOSING DATE</h2>
          <p className="text-sm leading-7">The closing shall take place on or before: <span className="inline-block min-w-48 border-b border-dotted border-foreground/50 px-1">{value(data, 'closing_date')}</span></p>
          {!value(data, 'closing_date') && <p className="text-xs text-muted-foreground">Closing date is pending administrator completion.</p>}
        </section>

        <section aria-labelledby="title-inspection-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="title-inspection-heading" className="text-base font-bold">3. TITLE &amp; INSPECTION</h2>
          <p className="text-sm leading-7">Buyer and Seller Agree to use <span className="inline-block min-w-48 border-b border-dotted border-foreground/50 px-1 font-bold">
  {value(data, 'title_company')}
</span> title company for this transaction.</p>
          <p className="text-sm leading-7">Buyer shall have <span className="inline-block min-w-16 border-b border-dotted border-foreground/50 px-1 text-center font-bold">
  {value(data, 'inspection_days')}
</span> days to do an inspection.</p>
          {(!value(data, 'title_company') || !value(data, 'inspection_days')) && <p className="text-xs text-muted-foreground">Title company and inspection period are pending administrator completion.</p>}
        </section>

        <section aria-labelledby="as-is-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="as-is-heading" className="text-base font-bold">4. AS-IS SALE</h2>
          <p className="text-sm leading-7">Buyer acknowledges that they are purchasing the property in as-is condition.</p>
        </section>

        <section aria-labelledby="default-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="default-heading" className="text-base font-bold">5. DEFAULT</h2>
          <p className="text-sm leading-7">If Buyer defaults, Seller may retain the earnest money Deposit as liquidated damages.</p>
        </section>

        <section aria-labelledby="closing-costs-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="closing-costs-heading" className="text-base font-bold">6. PRORATIONS &amp; CLOSING COSTS</h2>
          <p className="text-sm leading-7">Buyer and Seller shall each be responsible for their own closing costs unless otherwise agreed.</p>
        </section>

        <section aria-labelledby="assignability-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="assignability-heading" className="text-base font-bold">7. ASSIGNABILITY</h2>
          <p className="text-sm leading-7">Buyer shall have the unrestricted right to assign and market this Agreement to any other party.</p>
        </section>

        <section aria-labelledby="governing-law-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="governing-law-heading" className="text-base font-bold">8. GOVERNING LAW</h2>
          <p className="text-sm leading-7">This Agreement shall be governed by the laws of the State of Michigan, USA.</p>
        </section>

        <section aria-labelledby="entire-agreement-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="entire-agreement-heading" className="text-base font-bold">9. ENTIRE AGREEMENT</h2>
          <p className="text-sm leading-7">This Agreement constitutes the entire agreement between the parties and supersedes all prior discussions or agreements. Any modifications must be in writing and signed by both parties.</p>
        </section>

        <section aria-labelledby="disclosure-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="disclosure-heading" className="text-base font-bold">10. DISCLOSURE</h2>
          <p className="text-sm leading-7">The parties hereby agree, understand and acknowledge that the Buyer is an investor and is not acting as an agent, employee, broker, representative or fiduciary of the Seller. All parties agree to hold each other harmless for any issues, legal or otherwise, arising at any time as it pertains to the sale of the property. The parties agree that there shall be no litigation involving this Agreement. In the event there is any dispute regarding the interpretation or enforcement of this Agreement, then Buyer and the Seller agree that such dispute shall be heard by a single arbitrator in binding arbitration appointed by the American Arbitration Association (&ldquo;AAA&rdquo;) in Michigan pursuant to the applicable AAA rules.</p>
        </section>

        <section aria-labelledby="electronic-signatures-heading" className="flex flex-col gap-3 border-t border-border pt-5">
          <h2 id="electronic-signatures-heading" className="text-base font-bold">11. Electronic Signatures</h2>
          <p className="text-sm leading-7">Any signature on this Agreement delivered by email or other electronic transmission will be deemed valid and binding as if an original signature had been provided.</p>
        </section>

     <section aria-labelledby="other-conditions-heading" className="flex flex-col gap-3 border-t border-border pt-5">
  <h2 id="other-conditions-heading" className="text-base font-bold">
    12. Other Conditions (if any):
  </h2>
  <p className="min-h-16 whitespace-pre-wrap border-b border-dotted border-foreground/40 pb-2 text-sm font-bold leading-7">
    {value(data, 'additional_terms')}
  </p>
</section>

        <section aria-label="Agreement signatures" className="flex flex-col gap-6 border-t border-border pt-6">
          <p className="text-sm leading-7">In Witness Whereof, the parties have executed this Purchase Agreement effective as of the date signed below.</p>
          <div className="grid gap-8 sm:grid-cols-2">
            <div className="flex flex-col gap-2 text-sm">
              <p className="font-bold">SELLER:</p>
              <div className="flex flex-col gap-0">
                
  <p className="m-0 leading-5" >
  <span className="font-bold">{value(data, 'seller_name') || 'Amazon Homes'}</span>
  </p>
  <span className="w-64 border-b border-foreground" />
</div>
              <p>Printed Name: <span className="inline-block min-w-24 border-b border-dotted border-foreground/40">{value(data, 'seller_name')}</span></p>
              <p>Date: <span className="inline-block min-w-24 border-b border-dotted border-foreground/40" aria-label="Seller signature date" /></p>
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <p className="text-sm leading-7">The undersigned purchaser hereby acknowledges the receipt of Seller&apos;s signed acceptance of the foregoing Purchase Agreement.</p>
              <p className="font-bold">BUYER:</p>
              <div className="w-64">
  <p className="m-0 text-sm leading-5 font-bold">
    {legalName || value(data, 'buyer_name')}
  </p>
  <div className="border-b border-foreground" />
</div>
              <p>Printed Name: <span className="inline-block min-w-24 border-b border-dotted border-foreground/40">{legalName}</span></p>
              {hasCompanyBuyer ? (readOnly ? (
                <p>Its: <span className="inline-block min-w-24 border-b border-dotted border-foreground/40">{buyerCapacity}</span></p>
              ) : (
                <div className="grid max-w-xs gap-1">
                  <Label htmlFor="buyer-capacity" className="text-sm font-normal">Its (optional):</Label>
                  <Input id="buyer-capacity" autoComplete="organization-title" maxLength={100} value={buyerCapacity} onChange={(event) => onBuyerCapacityChange(event.target.value)} />
                  <p className="text-xs text-muted-foreground">You may add a signing capacity for {value(data, 'buyer_company')} if applicable.</p>
                </div>
              )) : <p>Its: <span aria-hidden="true">&nbsp;</span><span className="sr-only">Not applicable for an individual buyer.</span></p>}
              <p>Date: <span className="inline-block min-w-40 border-b border-dotted border-foreground/40" aria-label={formattedSignatureDate ? `Investor signature date: ${formattedSignatureDate}` : 'Investor signature date: awaiting investor signature'}>{formattedSignatureDate || 'Awaiting investor signature'}</span></p>
            </div>
          </div>
        </section>
      </div>
    </article>
  )
}
