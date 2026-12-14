const ITEMS = [
  'PDF', 'JPG', 'PNG', 'WebP', 'Scans read with OCR', 'GSTIN check digit', 'CGST + SGST', 'IGST', 'Line items add up',
  'Tax rate slabs', 'Duplicate invoices', 'Due dates', 'Approval trail', 'Tally XML', 'Excel', 'CSV',
]

function Row({ hidden = false }: { hidden?: boolean }) {
  return (
    <ul className="flex shrink-0 items-center" aria-hidden={hidden || undefined} aria-label={hidden ? undefined : 'Supported formats and checks'}>
      {ITEMS.map((t) => (
        <li key={t} className="flex items-center">
          <span className="num px-5 text-sm text-muted-foreground">{t}</span>
          <span aria-hidden="true" className="size-1.5 rotate-45 bg-primary" />
        </li>
      ))}
    </ul>
  )
}

/** Moves left to right. Slower, not stopped, under prefers-reduced-motion; pauses on hover and focus. */
export function Marquee() {
  return (
    <div className="marquee relative mt-16 overflow-hidden border-y py-3.5 [mask-image:linear-gradient(90deg,transparent,#000_8%,#000_92%,transparent)]">
      <div className="marquee-track flex w-max">
        <Row />
        <Row hidden />
      </div>
    </div>
  )
}
