const PARTS = [
  { value: '27', label: 'State code', note: 'Maharashtra' },
  { value: 'AAPFU0939F', label: 'PAN', note: 'Of the business' },
  { value: '1', label: 'Entity number', note: 'Registrations under that PAN' },
  { value: 'Z', label: 'Fixed letter', note: 'Always Z' },
  { value: 'V', label: 'Check digit', note: 'Computed from the other 14' },
]

export function Gst() {
  return (
    <section id="gst" className="mx-auto grid max-w-6xl gap-12 px-5 pt-24 md:px-8 md:pt-32 lg:grid-cols-2 lg:gap-16">
      <div>
        <h2 className="text-3xl font-semibold md:text-5xl">Built for Indian GST, not retrofitted</h2>
        <p className="mt-5 max-w-lg text-lg text-muted-foreground">
          A GSTIN is not just fifteen characters. InvoiceIQ takes it apart the way the tax system builds it, so a misread digit is caught on upload and not at filing time.
        </p>
        <p className="mt-4 max-w-lg text-muted-foreground">
          Tax type is checked against the supplier's state and the place of supply. Same state means CGST and SGST in equal halves. Different states mean IGST. A mix, or a rate that is not a GST slab, is flagged.
        </p>
      </div>
      <div className="sheet p-5 md:p-6">
        <p className="text-sm text-muted-foreground">How a GSTIN is read</p>
        <p className="num mt-2 text-2xl font-semibold tracking-wider sm:text-3xl" aria-label="27 AAPFU0939F 1 Z V">
          27 AAPFU0939F 1 Z V
        </p>
        <dl className="mt-5 divide-y border-y">
          {PARTS.map((p) => (
            <div key={p.label} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-x-4 py-2.5 sm:grid-cols-[8rem_7.5rem_minmax(0,1fr)]">
              <dt className="num text-sm font-semibold">{p.value}</dt>
              <dd className="text-sm">{p.label}</dd>
              <dd className="col-span-2 -mt-0.5 text-sm text-muted-foreground sm:col-span-1 sm:mt-0">{p.note}</dd>
            </div>
          ))}
        </dl>
        <table className="mt-5 w-full text-left text-sm">
          <caption className="sr-only">Which tax applies</caption>
          <thead>
            <tr className="text-muted-foreground">
              <th scope="col" className="pb-1.5 font-normal">Supplier and buyer</th>
              <th scope="col" className="pb-1.5 font-normal">Tax charged</th>
            </tr>
          </thead>
          <tbody className="divide-y border-t">
            <tr><td className="py-2">Same state</td><td className="py-2 font-medium">CGST + SGST, equal halves</td></tr>
            <tr><td className="py-2">Different states</td><td className="py-2 font-medium">IGST</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}
