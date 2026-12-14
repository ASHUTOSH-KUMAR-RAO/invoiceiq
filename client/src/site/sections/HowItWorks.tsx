const STEPS = [
  { title: 'Upload', text: 'Drop in PDFs or photos, up to 10 MB each. Text PDFs are read directly; scans and photos go through OCR.' },
  { title: 'Extract', text: 'AI reads the vendor, GSTIN, dates, line items and taxes, and marks how sure it is about each field.' },
  { title: 'Validate', text: 'The GSTIN check digit, the tax split, the totals and duplicates are checked before anyone sees the invoice.' },
  { title: 'Approve and export', text: 'An approver other than the uploader signs it off. Approved invoices export to Tally XML or Excel.' },
]

export function HowItWorks() {
  return (
    <section id="how" className="mx-auto max-w-6xl px-5 pt-24 md:px-8 md:pt-32">
      <h2 className="max-w-2xl text-3xl font-semibold md:text-5xl">Four steps between an invoice and the books</h2>
      <ol className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="border-t-2 border-foreground pt-4">
            <span className="num text-sm text-muted-foreground">Step {i + 1}</span>
            <h3 className="mt-1 text-2xl font-semibold">{s.title}</h3>
            <p className="mt-2 text-muted-foreground">{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
