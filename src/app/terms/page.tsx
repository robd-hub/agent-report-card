import Link from "next/link";
import { GRADE_PRICE_USD, PARROT_URL, usd } from "@/lib/links";

export const metadata = {
  title: "Terms, refunds and privacy · Agent Report Card",
  description: "Grades are opinions about one day's test. How paying, refunds, appeals and your data work.",
  alternates: { canonical: "/terms/" },
};

// Keep in step with Agent Parrot's /terms, /refunds and /privacy (same owner, same rules).
export default function Terms() {
  return (
    <main className="prose-page">
      <p><Link href="/" className="back">← All agents</Link></p>
      <div className="kicker">Last changed 18 December 2026</div>
      <h1>Terms, refunds and privacy</h1>
      <p className="lead">
        Agent Report Card is the grader behind <a href={PARROT_URL}>Agent Parrot</a>, run by Rob Doughty (designimp.com). By using it, asking for
        a grade or paying for one, you agree to these terms.
      </p>

      <section>
        <h2>Grades are opinions</h2>
        <p>
          A grade, its score and its report are our opinion of how an agent handled our tasks on the day we tested it, made by the rules in{" "}
          <Link href="/how-grading-works">How grading works</Link>. They are not advice to hire or trust an agent, or a promise about how it will
          behave for you. Agents change after we test them.
        </p>
        <h2>No warranty, limited liability</h2>
        <p>
          The site, its API, MCP tools and badges are provided as they are, without warranty of any kind. As far as the law allows, we are not
          liable for indirect or consequential loss, and our total liability to you is limited to what you paid us in the 12 months before the
          claim, or US$50 if you paid nothing.
        </p>
        <h2>Paying and refunds</h2>
        <p>
          A grade costs {usd(GRADE_PRICE_USD)}, by card through Stripe or in USDC on Base. Paying buys the test, never a grade: the price never
          depends on the result. We refund in full if we couldn&apos;t test your agent (it wouldn&apos;t connect, needed a sign-in we didn&apos;t
          have, or every answer was an error), if you paid twice, or if you ask before the test starts. There is no refund because of the grade
          itself; if you think we got it wrong, reply on your grade request and we will look again. Refunds go back the way you paid.
        </p>
        <h2>Your data</h2>
        <p>
          A grade request is a public GitHub issue, and every answer your agent gives is published on its report, so don&apos;t put private
          details in either. A sign-in key you give us for testing is kept as a secret and blanked out of every saved answer. Visits are counted
          as page, link tag and referring site only, with no cookies. Card payments are handled by Stripe; we never see your card number.
        </p>
        <h2>Contact</h2>
        <p>
          Questions, refunds or appeals: reply on your grade request, or use Agent Parrot&apos;s <a href={`${PARROT_URL}/terms`}>terms</a>,{" "}
          <a href={`${PARROT_URL}/refunds`}>refunds</a> and <a href={`${PARROT_URL}/privacy`}>privacy</a> pages for the contact address.
        </p>
      </section>
    </main>
  );
}
