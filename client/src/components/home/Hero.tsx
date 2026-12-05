import { gsap } from 'gsap'
import { useReducedMotion } from 'framer-motion'
import { useLayoutEffect, useRef, useState } from 'react'
import { DropZone } from './DropZone'
import { InvoiceReader } from './InvoiceReader'

export function Hero() {
  const [file, setFile] = useState({ name: 'sharma-office-supplies.pdf', run: 0 })
  const root = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()

  // Hero reveal: headline lines rise out of a mask, then the rest settles in.
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      gsap.from('[data-line] > span', { yPercent: reduced ? 40 : 110, opacity: 0, duration: reduced ? 0.5 : 0.9, ease: 'power3.out', stagger: 0.12, clearProps: 'transform,opacity' })
      gsap.from('[data-rise]', { opacity: 0, y: reduced ? 0 : 14, duration: 0.7, ease: 'power2.out', stagger: 0.1, delay: 0.35, clearProps: 'transform,opacity' })
    }, root)
    return () => ctx.revert()
  }, [reduced])

  return (
    <section ref={root} className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-10 px-5 pt-10 md:px-8 md:pt-16 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-start lg:gap-14">
      <div>
        <h1 className="text-[2.5rem] font-semibold leading-[1.02] sm:text-6xl lg:text-7xl">
          <span data-line className="block overflow-hidden pb-1"><span className="block">Every invoice,</span></span>
          <span data-line className="block overflow-hidden pb-1"><span className="block">read line by line.</span></span>
        </h1>
        <p data-rise className="mt-6 max-w-lg text-lg text-muted-foreground">
          Upload a PDF or a photo. InvoiceIQ pulls out the vendor, GSTIN, line items and taxes, checks the maths, and sends it for approval.
        </p>
        <div data-rise className="mt-8 max-w-xl">
          <DropZone onFile={(name) => setFile((f) => ({ name, run: f.run + 1 }))} />
        </div>
      </div>
      <div data-rise>
        <InvoiceReader fileName={file.name} runKey={file.run} />
      </div>
    </section>
  )
}
