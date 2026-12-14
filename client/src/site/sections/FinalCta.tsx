import { DemoButton, SignInButton } from '../Cta'

export function FinalCta() {
  return (
    <section className="mx-auto max-w-6xl px-5 pt-24 md:px-8 md:pt-32">
      <div className="sheet px-6 py-12 md:px-12 md:py-16">
        <h2 className="max-w-2xl text-3xl font-semibold md:text-5xl">Watch an invoice go from upload to Tally.</h2>
        <p className="mt-4 max-w-xl text-lg text-muted-foreground">The demo is a sample company with sample invoices. It takes one click.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <DemoButton />
          <SignInButton />
        </div>
      </div>
    </section>
  )
}
