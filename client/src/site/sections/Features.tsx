import { BarChart3, Copy, FileDown, ListChecks, ScanText, ScrollText, ShieldCheck, UserCheck, type LucideIcon } from 'lucide-react'

const FEATURES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: ScanText, title: 'OCR and AI extraction', text: 'Reads text PDFs, scans and phone photos. Every field carries a confidence level, and the weak ones are flagged for a human.' },
  { icon: ShieldCheck, title: 'GSTIN validation with checksum', text: 'Catches misread GSTINs by format, state code and check digit, so a bad character never reaches your ledger.' },
  { icon: ListChecks, title: 'CGST + SGST or IGST', text: 'Checks that the tax type matches the supplier and place of supply, that the split is equal, and that rates are real GST slabs.' },
  { icon: UserCheck, title: 'Approval workflow', text: 'Submit, approve, reject or hold. Whoever uploaded or reviewed an invoice cannot approve it, so two people always see it.' },
  { icon: Copy, title: 'Duplicate detection', text: 'Flags the same file uploaded twice, the same invoice number from one vendor, and the same amount on the same date, before anything is paid twice.' },
  { icon: ScrollText, title: 'Audit log', text: 'Every upload, correction, approval and export is recorded with who did it and when.' },
  { icon: FileDown, title: 'Tally XML and Excel export', text: 'Vouchers import into Tally Prime with your own ledger names. Excel and CSV exports are guarded against formula injection.' },
  { icon: BarChart3, title: 'Analytics', text: 'Spend over time, top vendors, approval cycle times, what is overdue, and how often the AI needed correcting.' },
]

export function Features() {
  return (
    <section id="features" className="mx-auto max-w-6xl px-5 pt-24 md:px-8 md:pt-32">
      <h2 className="max-w-2xl text-3xl font-semibold md:text-5xl">Everything an accounts payable desk repeats, done once</h2>
      <ul className="mt-12 grid gap-x-12 md:grid-cols-2">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-4 border-t py-6">
            <Icon className="mt-1 size-6 shrink-0" aria-hidden="true" />
            <div>
              <h3 className="text-xl font-semibold">{title}</h3>
              <p className="mt-1.5 text-muted-foreground">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
