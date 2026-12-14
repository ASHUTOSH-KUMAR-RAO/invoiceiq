import { Doc, Part } from './Doc'

export default function Security() {
  return (
    <Doc title="Security" intro="What InvoiceIQ does to protect accounts and invoices, written so you can check each point against how the app behaves. It is a demo project, so use sample data only.">
      <Part title="Accounts and sessions">
        <ul>
          <li>Passwords are hashed with Argon2. Sign-in, sign-up and token refresh are rate limited.</li>
          <li>The short-lived access token is kept in memory only, never in local storage.</li>
          <li>The refresh token is an HttpOnly cookie. Refresh and sign-out requests are accepted only from the app's own origin.</li>
        </ul>
      </Part>
      <Part title="Access control">
        <ul>
          <li>Three roles, admin, approver and uploader, are enforced by the server on every request, not just hidden in the interface.</li>
          <li>Every query is scoped to your organisation, so one organisation cannot read another's invoices.</li>
          <li>Separation of duties: the person who uploaded or reviewed an invoice cannot approve it.</li>
        </ul>
      </Part>
      <Part title="Uploads">
        <ul>
          <li>The file type comes from the file's own bytes, not its name. Only PDF, JPG, PNG and WebP are accepted, up to 10 MB.</li>
          <li>Images are re-encoded without metadata, and oversized images are rejected.</li>
          <li>Invoice files are served privately, only to signed-in members of the organisation that owns them.</li>
        </ul>
      </Part>
      <Part title="Exports">
        <p>CSV and Excel cells that start with =, +, - or @ are neutralised so a malicious vendor name cannot run as a formula. Tally XML is escaped, and invoices that cannot be posted cleanly are skipped and counted.</p>
      </Part>
      <Part title="Accountability">
        <p>An audit log records uploads, corrections, approvals, payments and exports with the person and the time.</p>
      </Part>
      <Part title="Limits">
        <p>This is a demo and has not been through a third-party security audit. Do not put real financial data in it. See the <a href="/privacy">privacy page</a> for what is stored.</p>
      </Part>
    </Doc>
  )
}
