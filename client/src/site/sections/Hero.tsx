import { DemoButton, SignInButton } from '../Cta'
import { DashboardPeek } from './DashboardPeek'
import { InvoiceReader } from './InvoiceReader'

export function Hero() {
  return (
    <section className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-12 px-5 pt-10 md:px-8 md:pt-16 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] lg:items-start lg:gap-14">
      <div className="lg:sticky lg:top-24">
        <h1 className="text-[2.5rem] font-semibold leading-[1.04] sm:text-6xl lg:text-[3.75rem]">
          Invoices read, GST-checked and approved, then straight into Tally.
        </h1>
        <p className="mt-6 max-w-xl text-lg text-muted-foreground">
          Upload a PDF or a photo. InvoiceIQ extracts every field, validates the GSTIN and the tax split, routes the invoice through approval, and exports it to Tally or Excel.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <DemoButton />
          <SignInButton />
        </div>
        <p className="mt-4 text-sm text-muted-foreground">The demo opens a sample workspace with sample invoices. No sign-up needed.</p>
      </div>
      <div className="space-y-6">
        <InvoiceReader />
        <div className="lg:ml-auto lg:w-[88%]">
          <DashboardPeek />
        </div>
      </div>
    </section>
  )
}
