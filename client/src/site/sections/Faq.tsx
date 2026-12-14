import { Plus } from 'lucide-react'

const FAQS = [
  { q: 'Which files can I upload?', a: 'PDF, JPG, PNG and WebP, up to 10 MB each. Text PDFs are read directly. Scans and photos are read with OCR.' },
  { q: 'What if the AI reads something wrong?', a: 'Each field shows how confident the reading is, and weak ones are flagged. You correct them on the review screen before the invoice goes for approval, and the corrections are tracked. If no AI key is configured, a rule-based reader still extracts the fields.' },
  { q: 'What does the GST validation check?', a: 'GSTIN format, state code and check digit; whether CGST and SGST or IGST is right for the supplier and place of supply; that the tax split is equal; that rates are GST slabs; that line items add up to the subtotal and the total; and whether the invoice is a duplicate.' },
  { q: 'Who can approve an invoice?', a: 'Admins and approvers. The person who uploaded an invoice, or reviewed it, cannot approve it, so a second person always signs off.' },
  { q: 'How does the Tally export work?', a: 'Approved and paid invoices export as Tally Prime XML for Import Data, then Vouchers. You set the ledger names in Settings. Invoices missing a date, vendor or total are skipped and counted, never exported half-formed. Excel and CSV exports are available too.' },
  { q: 'What does "Try the demo" do?', a: 'It signs you in as the admin of a sample company with around 140 sample invoices. Other visitors can use the same workspace, so do not enter anything private.' },
  { q: 'Is InvoiceIQ production software?', a: 'No. It is a demo and portfolio project. Use sample data only, and do not upload real invoices.' },
]

export function Faq() {
  return (
    <section id="faq" className="mx-auto max-w-6xl px-5 pt-24 md:px-8 md:pt-32">
      <h2 className="text-3xl font-semibold md:text-5xl">Questions people ask first</h2>
      <div className="mt-10 max-w-3xl border-b">
        {FAQS.map((f) => (
          <details key={f.q} name="faq" className="group border-t">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 text-lg font-medium [&::-webkit-details-marker]:hidden">
              {f.q}
              <Plus className="size-5 shrink-0 transition-transform duration-200 group-open:rotate-45" aria-hidden="true" />
            </summary>
            <p className="max-w-2xl pb-5 text-muted-foreground">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
