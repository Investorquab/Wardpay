import Link from 'next/link';
import { connection } from 'next/server';
import { Stamp } from '@/components/stamp';
import { wardpay } from '@/server/app';
import { config } from '@/server/config';

const RULES: Array<[string, string]> = [
  ['R1', 'The invoice asks to pay an address the vendor never registered.'],
  ['R2', 'The right address, on a chain the vendor doesn’t use.'],
  ['R3', 'The right address, in a token the vendor doesn’t accept.'],
  ['R4', 'An address change that is still inside its 72-hour wait.'],
  ['R5', 'An invoice number this vendor already sent.'],
  ['R6', 'An amount above the limit you set for this vendor.'],
  ['R7', 'Terms that have expired, or are dated in the future.'],
  ['R8', 'Terms signed by a key that isn’t the vendor’s owner or agent.'],
  ['R9', 'HSP prepares a transfer that differs from what you approved.'],
  ['R10', 'A vendor you never approved, or an invoice meant for someone else.'],
];

export default async function Home() {
  await connection();
  const cfg = config();
  let stats: ReturnType<ReturnType<typeof wardpay>['stats']> | null = null;
  try {
    stats = wardpay().stats();
  } catch {
    stats = null;
  }

  return (
    <main className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
      <section className="grid items-center gap-10 py-10 lg:grid-cols-[1.05fr_1fr] lg:py-16">
        <div>
          <h1 className="text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
            Pay the vendor.
            <br />
            Not the impostor.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-soft">
            The most common business payment scam is a real-looking invoice that says “please pay our new
            account”. Wardpay checks every bill before your company pays it, and pays only the address the
            vendor registered on HSK Chain. Changing that address takes 72 hours, in public.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/app#try"
              className="rounded bg-ink px-5 py-3 font-semibold text-paper hover:opacity-90"
            >
              Try it in 60 seconds
            </Link>
            <Link href="#how" className="rounded border border-ink px-5 py-3 font-semibold hover:bg-sheet">
              How it works
            </Link>
          </div>
          <p className="mt-4 text-sm text-ink-soft">
            No wallet or sign-up needed to try it: send fake bills through the real checks and watch each one
            get stamped.
          </p>
        </div>

        <ForgedInvoice />
      </section>

      <section className="border-t border-rule py-12" aria-labelledby="doors-title">
        <h2 id="doors-title" className="text-2xl font-extrabold tracking-tight">
          Where do you start?
        </h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {[
            {
              href: '/app#try',
              title: 'Just looking',
              body: 'Open the demo company and press the test buttons. Fake bills get refused, the real one can be paid.',
              cta: 'Try the demo',
            },
            {
              href: '/app',
              title: 'I pay bills',
              body: 'Sign in with your wallet, create your company, approve the vendors you work with, then pay checked bills.',
              cta: 'Go to Pay bills',
            },
            {
              href: '/vendor',
              title: 'I send bills',
              body: 'Register where you get paid, once. Then your billing agent sends invoices from the command line or from Claude.',
              cta: 'Go to Get paid',
            },
          ].map((d) => (
            <Link key={d.title} href={d.href} className="sheet group block p-5 hover:border-ink">
              <h3 className="text-lg font-bold">{d.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">{d.body}</p>
              <span className="mt-3 inline-block font-semibold text-approve group-hover:underline">
                {d.cta}
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section id="how" className="scroll-mt-6 border-t border-rule py-12">
        <h2 className="text-2xl font-extrabold tracking-tight">How a bill gets paid</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-ink-soft">
          Most safeguards for agent payments check what the payer’s agent signs. Wardpay also checks{' '}
          <strong className="text-ink">who gets paid</strong>, against a record only the vendor can change,
          slowly and in public.
        </p>
        <ol className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            [
              'The vendor registers',
              'Once, from their own wallet, on “Get paid”: their business name, where they get paid, and which billing agent may send invoices.',
            ],
            [
              'Their agent sends a bill',
              'The vendor’s billing agent signs the bill and sends it to your company’s payer ID. You approved this vendor once, with a limit.',
            ],
            [
              'Wardpay checks it',
              'Ten fixed safety rules run against the public registry. Any one refusal stops the payment; no AI decides.',
            ],
            [
              'You sign, HSP pays',
              'On “Pay bills” you approve and sign once in your wallet. HSP moves the USDC, and Wardpay confirms it on chain.',
            ],
          ].map(([title, body], i) => (
            <li key={title} className="sheet p-5">
              <span className="text-sm font-semibold text-ink-soft">Step {i + 1}</span>
              <h3 className="mt-1 text-lg font-bold">{title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section
        className="grid gap-10 border-t border-rule py-12 lg:grid-cols-[1fr_1.2fr]"
        aria-labelledby="agents-title"
      >
        <div>
          <h2 id="agents-title" className="text-2xl font-extrabold tracking-tight">
            Agents on both sides of the bill
          </h2>
          <p className="mt-3 max-w-md leading-relaxed text-ink-soft">
            The vendor runs the <strong className="text-ink">Wardpay vendor agent</strong>: a command-line
            tool and an MCP server, so an assistant like Claude can send bills for them. It signs each bill
            with a billing-agent key that can never change where the money goes, and gets an answer straight
            back.
          </p>
          <p className="mt-3 max-w-md leading-relaxed text-ink-soft">
            The paying company runs <strong className="text-ink">Wardpay</strong>: it checks every bill, and
            pays the approved ones through HSP after one signature.
          </p>
          <a
            href="https://github.com/Investorquab/Wardpay/tree/main/apps/vendor-agent#readme"
            className="mt-5 inline-block font-semibold text-approve hover:underline"
          >
            Set up the vendor agent
          </a>
        </div>
        <div className="min-w-0 space-y-4">
          <figure className="overflow-hidden rounded border border-rule bg-ink text-[13px] leading-relaxed text-paper">
            <figcaption className="border-b border-paper/15 px-4 py-2 text-paper/70">
              Vendor’s terminal
            </figcaption>
            <pre className="overflow-x-auto px-4 py-3 font-mono">
              <code>
                {`$ wardpay-vendor send --invoice NSD-001 --amount 42.50
Accepted: NSD-001 is ready to be paid.

$ wardpay-vendor send --invoice NSD-002 --amount 42.50 \\
    --pay-to-override 0x7d2E…c41A
Refused (R1): Asks to pay 0x7d2E…c41A, but the vendor’s
registered address is 0xC3da…FcB2.`}
              </code>
            </pre>
          </figure>
          <figure className="sheet p-4 text-[15px]">
            <figcaption className="text-sm text-ink-soft">The same agent, from Claude</figcaption>
            <p className="mt-2">
              <span className="font-semibold">You:</span> Bill Night Owl Bakery $120 for November hosting.
            </p>
            <p className="mt-1">
              <span className="font-semibold">Claude</span>{' '}
              <span className="text-ink-soft">(send_invoice):</span> Accepted. NSD-003 is ready for the
              customer to pay.
            </p>
          </figure>
        </div>
      </section>

      <section className="grid gap-10 border-t border-rule py-12 lg:grid-cols-[1fr_1.3fr]">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">What it refuses</h2>
          <p className="mt-3 max-w-md leading-relaxed text-ink-soft">
            Fake invoices and swapped payee details cost US businesses about $3 billion in 2025 (FBI IC3).
            When agents pay agents, the attack is one changed field. Each of these has a test and a button in
            the demo.
          </p>
          <p className="mt-3 max-w-md leading-relaxed text-ink-soft">
            The rules are fixed on purpose: if a setting could switch one off, so could anyone who broke into
            your account. What you choose is which vendors you trust and the most each may bill.
          </p>
          {stats ? (
            <dl className="mt-8 grid max-w-sm grid-cols-2 gap-x-6 gap-y-4">
              <Stat label="Invoices checked" value={stats.invoices} />
              <Stat label="Refused" value={stats.refused} />
              <Stat label="Paid through HSP (live)" value={stats.livePayments} />
              <Stat label="Confirmed on chain" value={stats.livePaymentsVerifiedOnChain} />
            </dl>
          ) : null}
        </div>
        <table className="w-full text-left text-[15px]">
          <tbody>
            {RULES.map(([rule, text]) => (
              <tr key={rule} className="border-b border-rule align-top">
                <th scope="row" className="w-14 py-2.5 pr-3 font-bold text-refuse">
                  {rule}
                </th>
                <td className="py-2.5 leading-snug">{text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="border-t border-rule pt-8 text-sm leading-relaxed text-ink-soft">
        Built for the HSK Chain Horizon Hackathon, Seoul, on HSK Chain and HSP Agentic Payment.{' '}
        {cfg.hspMode === 'live'
          ? 'Payments run on HSP’s test environment with test USDC.'
          : 'HSP is simulated on this server right now; no funds move.'}
      </p>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-sm text-ink-soft">{label}</dt>
      <dd className="text-3xl font-extrabold">{value}</dd>
    </div>
  );
}

/** The hero: a real-looking forged invoice, stamped. */
function ForgedInvoice() {
  return (
    <figure
      className="sheet relative mx-auto w-full max-w-md p-6 sm:p-8"
      aria-label="A forged invoice, refused"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-ink-soft">Invoice from</p>
          <p className="text-lg font-bold">Studio Hosting Ltd.</p>
        </div>
        <p className="text-right text-sm text-ink-soft">
          INV-2026-0042
          <br />
          27 Nov 2026
        </p>
      </div>
      <table className="mt-6 w-full text-[15px]">
        <tbody>
          <tr className="border-b border-rule">
            <td className="py-2">November hosting</td>
            <td className="py-2 text-right font-semibold">$1,240.00</td>
          </tr>
          <tr>
            <td className="py-2 font-bold">Total due</td>
            <td className="py-2 text-right font-extrabold">$1,240.00 USDC</td>
          </tr>
        </tbody>
      </table>
      <div className="mt-5 space-y-2 rounded border border-rule p-3 text-sm">
        <p>
          <span className="text-ink-soft">Pay to </span>
          <span className="addr font-semibold text-refuse line-through decoration-2">0x7d2E…c41A</span>
          <span className="text-ink-soft"> (“our new account”)</span>
        </p>
        <p>
          <span className="text-ink-soft">Registered on HSK Chain </span>
          <span className="addr font-semibold">0x52b9…0e19</span>
        </p>
      </div>
      <div className="mt-6 flex items-end justify-between gap-4">
        <p className="min-w-0 flex-1 text-sm leading-snug text-ink-soft">
          Signed by the vendor’s own billing agent. Its key was stolen.
        </p>
        <Stamp tone="refuse" size="lg" detail="Rule R1" fresh>
          Refused
        </Stamp>
      </div>
    </figure>
  );
}
