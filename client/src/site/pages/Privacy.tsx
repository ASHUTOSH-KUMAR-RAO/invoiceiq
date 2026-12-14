import { Doc, Part } from './Doc'

export default function Privacy() {
  return (
    <Doc title="Privacy" intro="InvoiceIQ is a demo and portfolio project. This page says what it stores, what it sets in your browser, and which services see your invoices.">
      <Part title="What is stored">
        <ul>
          <li>Your name, email address and a hashed password (Argon2), when you create an account.</li>
          <li>The organisation you create, its members and their roles.</li>
          <li>Invoice files you upload, the fields read from them, your corrections, and comments.</li>
          <li>An audit log of actions: who uploaded, edited, approved, paid or exported what, and when.</li>
        </ul>
      </Part>
      <Part title="In your browser">
        <ul>
          <li>A refresh cookie (HttpOnly) that keeps you signed in. It is required for sign-in to work.</li>
          <li>Local storage keeps your theme choice and a flag that a session exists. Nothing else.</li>
        </ul>
        <p>There are no analytics scripts, advertising trackers or third-party cookies.</p>
      </Part>
      <Part title="Services that see invoice data">
        <ul>
          <li>The text of an invoice is sent to an AI provider (Groq) to extract fields, when an API key is configured. Without one, a local rule-based reader is used.</li>
          <li>If email is configured, notification emails go through Resend.</li>
          <li>The site and database run on hosting providers chosen for this demo.</li>
        </ul>
      </Part>
      <Part title="Demo data">
        <p>
          Use sample data only. Do not upload real or confidential invoices. Accounts and data can be deleted at any time without notice. The shared demo workspace is open to every visitor who clicks "Try the demo".
        </p>
      </Part>
      <Part title="Your choices">
        <p>You can clear the cookie and local storage in your browser at any time, which signs you out. This project has no support desk, so there is no process for data requests; it is not meant to hold real personal data.</p>
        <p>See also the <a href="/security">security details</a> and the <a href="/terms">terms</a>.</p>
      </Part>
    </Doc>
  )
}
