import type { Metadata } from "next";
import { Figure } from "../components/Figure";

export const metadata: Metadata = {
  title: "About",
  description: "Why we are building Vibemail.",
};

export default function About() {
  return (
    <main className="page">
      <section className="split split-reverse" aria-labelledby="about-heading">
        <div>
          <p className="eyebrow">About</p>
          <h1 id="about-heading" className="display">
            Email should feel lighter.
          </h1>
          <p className="lede">
            Vibemail started as a weekend experiment to stop dreading the
            inbox. We believe software should absorb the busywork and hand you
            back your attention.
          </p>
        </div>
        <Figure
          src="/images/about.svg"
          alt="Abstract sunset shapes over rolling hills"
          width={960}
          height={640}
          priority
        />
      </section>

      <section aria-labelledby="values-heading">
        <h2 id="values-heading" className="heading">
          What we care about
        </h2>
        <p className="lede">
          Quiet defaults, honest controls, and nothing that reads your mail
          without you knowing. Small team, long-term thinking.
        </p>
      </section>
    </main>
  );
}
