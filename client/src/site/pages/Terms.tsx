import { Doc, Part } from './Doc'

export default function Terms() {
  return (
    <Doc title="Terms" intro="InvoiceIQ is a demo and portfolio project, not a commercial service. By using it you agree to these short terms.">
      <Part title="What this is">
        <p>A working example of an accounts payable tool, built to show its design and engineering. It is provided as is, with no warranty and no promise that it stays online or keeps your data.</p>
      </Part>
      <Part title="Not advice">
        <p>The GST, GSTIN and total checks are aids for review. They are not tax, legal or accounting advice, and they can be wrong. Check anything that matters yourself before filing or paying.</p>
      </Part>
      <Part title="Use it with sample data">
        <ul>
          <li>Do not upload real, confidential or personal invoices.</li>
          <li>Do not upload anything unlawful, or files meant to harm the service or other visitors.</li>
          <li>Do not try to overload the service or reach other people's workspaces.</li>
        </ul>
      </Part>
      <Part title="Accounts and the shared demo">
        <p>You are responsible for what you do with your account. The demo workspace is shared by all visitors, and anything in it can be changed or removed by others. Accounts and data may be deleted at any time.</p>
      </Part>
      <Part title="Changes">
        <p>These terms may change. The date at the top shows the latest version. See also the <a href="/privacy">privacy page</a>.</p>
      </Part>
    </Doc>
  )
}
