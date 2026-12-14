import type { ReactNode } from 'react'

export const UPDATED = '14 December 2026'

export function Doc({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl px-5 pt-12 md:px-8 md:pt-20">
      <h1 className="text-4xl font-semibold md:text-6xl">{title}</h1>
      <p className="mt-5 text-lg text-muted-foreground">{intro}</p>
      <p className="num mt-3 text-sm text-muted-foreground">Updated {UPDATED}</p>
      <div className="mt-10 space-y-10">{children}</div>
    </article>
  )
}

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t pt-6">
      <h2 className="text-2xl font-semibold">{title}</h2>
      <div className="mt-3 space-y-3 text-muted-foreground [&_a]:font-medium [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4 [&_li]:ml-5 [&_li]:list-disc">{children}</div>
    </section>
  )
}
