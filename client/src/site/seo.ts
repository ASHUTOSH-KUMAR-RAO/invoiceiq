// Plain data (no imports) so the build-time prerender script can read it with Node directly.
export const SITE_NAME = 'InvoiceIQ'

export type PageMeta = { path: string; title: string; description: string; changefreq: string; priority: string }

export const PAGES: PageMeta[] = [
  {
    path: '/',
    title: 'InvoiceIQ: invoice PDF to Tally entry, GST checked',
    description:
      'Upload an invoice, let AI extract it, validate the GSTIN and tax split, approve it with separation of duties, and export to Tally XML or Excel.',
    changefreq: 'monthly',
    priority: '1.0',
  },
  {
    path: '/security',
    title: 'Security: how InvoiceIQ protects your data',
    description: 'Argon2 passwords, in-memory access tokens, role-based access, per-organisation isolation, an audit log and validated uploads.',
    changefreq: 'yearly',
    priority: '0.6',
  },
  {
    path: '/privacy',
    title: 'Privacy: what InvoiceIQ stores and why',
    description: 'InvoiceIQ is a demo project. This page lists the data it stores, the cookies it sets and the services that touch your invoices.',
    changefreq: 'yearly',
    priority: '0.3',
  },
  {
    path: '/terms',
    title: 'Terms: InvoiceIQ demo and portfolio project',
    description: 'InvoiceIQ is a demo and portfolio project provided as is. Read what that means before you create an account or upload a file.',
    changefreq: 'yearly',
    priority: '0.3',
  },
]
