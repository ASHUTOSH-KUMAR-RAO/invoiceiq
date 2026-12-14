const POINTS = [
  { title: 'Passwords are hashed with Argon2', text: 'Plain passwords are never stored. Sign-in and sign-up are rate limited.' },
  { title: 'Tokens stay out of storage', text: 'The access token lives in memory only. The refresh token is an HttpOnly cookie that scripts cannot read.' },
  { title: 'Roles and organisation walls', text: 'Admin, approver and uploader roles are enforced on the server, and every query is scoped to your organisation.' },
  { title: 'Uploads are checked, not trusted', text: 'File type is verified from the bytes, size is capped, and images are re-encoded without metadata.' },
  { title: 'Every change leaves a record', text: 'The audit log shows who uploaded, corrected, approved or exported each invoice.' },
  { title: 'Honest about what it is', text: 'InvoiceIQ is a demo and portfolio project. Use sample data, not real invoices.' },
]

export function Trust() {
  return (
    <section id="trust" className="mx-auto max-w-6xl px-5 pt-24 md:px-8 md:pt-32">
      <h2 className="max-w-2xl text-3xl font-semibold md:text-5xl">Careful with invoices, because they carry money</h2>
      <ul className="mt-12 grid gap-x-12 md:grid-cols-2 lg:grid-cols-3">
        {POINTS.map((p) => (
          <li key={p.title} className="border-t py-6">
            <h3 className="text-lg font-semibold">{p.title}</h3>
            <p className="mt-1.5 text-muted-foreground">{p.text}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2">
        <a href="/security" className="font-medium underline underline-offset-4">Read the security details</a>
      </p>
    </section>
  )
}
