import { Figure } from "./components/Figure";

const FEATURES = [
  {
    title: "Triage in seconds",
    body: "Vibemail reads the room: urgent threads rise, newsletters settle, and the rest waits its turn.",
    image: {
      src: "/images/triage.svg",
      alt: "Stack of email rows sorted by priority",
      width: 800,
      height: 600,
    },
  },
  {
    title: "Drafts that sound like you",
    body: "Start every reply from a draft in your own voice, then edit and send when it feels right.",
    image: {
      src: "/images/draft.svg",
      alt: "Email draft with a pencil about to edit it",
      width: 800,
      height: 600,
    },
  },
] as const;

export default function Home() {
  return (
    <main className="page">
      <section className="split" aria-labelledby="hero-heading">
        <div>
          <p className="eyebrow">Email, calmer</p>
          <h1 id="hero-heading" className="display">
            Your inbox, finally in order.
          </h1>
          <p className="lede">
            Vibemail sorts the noise from the signal so you can spend your
            morning on the messages that matter.
          </p>
        </div>
        <Figure
          src="/images/hero.svg"
          alt="Illustration of an inbox window with prioritized messages"
          width={960}
          height={720}
          priority
        />
      </section>

      <section aria-labelledby="features-heading">
        <h2 id="features-heading" className="heading">
          Built for the daily flood
        </h2>
        <div className="card-grid">
          {FEATURES.map(({ title, body, image }) => (
            <article key={title} className="card">
              <Figure {...image} />
              <h3 className="heading">{title}</h3>
              <p>{body}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
