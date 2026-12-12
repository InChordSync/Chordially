import { useEffect } from 'react';
import { LogoMark, Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-paths';

/** Where "open the app" goes. The app lives at the root of this site, on its own hash routes. */
const APP = '/#/';
const SUBJECTS = '/#/subjects';

const FEATURES: { icon: IconName; tone: string; title: string; text: string }[] = [
  {
    icon: 'learn',
    tone: 'sage',
    title: 'Short lessons that show the thinking',
    text: 'Each lesson is a handful of steps: the idea, worked examples you reveal one step at a time, a “your turn” you try first, and quick checks. Your place is saved.',
  },
  {
    icon: 'practise',
    tone: 'sky',
    title: 'Practice that explains itself',
    text: 'Answer, then see why a choice does not work, the common slip behind it and a worked solution. Take a hint or a second try and it is saved, but honestly marked as assisted.',
  },
  {
    icon: 'exam',
    tone: 'peach',
    title: 'Timed mock papers',
    text: 'Sit a paper with a running clock and no feedback until you submit, then see your result by objective and what to revisit.',
  },
  {
    icon: 'check2',
    tone: 'lav',
    title: 'Mastery you can trust',
    text: 'Progress comes from answers you gave without hints or guesses, shown as clear states rather than a percentage, and always says whether it is confirmed or still waiting to sync.',
  },
  {
    icon: 'wifioff',
    tone: 'sky',
    title: 'Works offline',
    text: 'Install it on your phone or computer. Lessons and practice keep working without a connection, and your answers are saved on the device until they can sync.',
  },
  {
    icon: 'user',
    tone: 'sage',
    title: 'No account needed to start',
    text: 'Begin as a guest straight away. Create an account later to keep your progress if you lose a device or want to continue on another.',
  },
];

const STEPS = [
  {
    n: '1',
    title: 'Choose a subject',
    text: 'Open the subject you want. Each subject keeps its own lessons, practice and progress, and you can switch from anywhere in the app.',
  },
  {
    n: '2',
    title: 'Learn a little, then practise',
    text: 'Work through one short lesson, then practise the objective with feedback until it feels solid.',
  },
  {
    n: '3',
    title: 'Check what you can do',
    text: 'Sit a timed paper when you are ready. Your progress page shows where each objective stands today.',
  },
];

const SHOTS = [
  {
    src: 'home-desktop',
    alt: 'The Chordially home screen with a prominent button to resume practice, lessons finished, objectives mastered and the subject switcher.',
    title: 'Pick up exactly where you left off',
    text: 'Home leads with one clear next step, then your progress at a glance and your subjects.',
  },
  {
    src: 'unit-desktop',
    alt: 'A unit shown as a path of lessons, each with its progress and a Start or Continue button.',
    title: 'A unit is a path, not a list',
    text: 'See which lessons are done, which is next, and practise any objective directly.',
  },
  {
    src: 'lesson-desktop',
    alt: 'A lesson with a steps list on the left and a worked example revealing its steps one at a time.',
    title: 'Lessons that reveal one step at a time',
    text: 'Maths is typeset properly, and you control the pace.',
  },
  {
    src: 'practice-desktop',
    alt: 'A practice question with the correct answer marked, the reason a wrong choice fails and a worked solution.',
    title: 'Feedback that teaches',
    text: 'Every answer comes with why, not just whether.',
  },
];

const FAQ: { q: string; a: string }[] = [
  {
    q: 'What can I learn on Chordially today?',
    a: 'Mathematics, starting with Quadratic Equations: seven lessons with practice questions and mock papers. More subjects will appear in the app as they are published; nothing is listed before then.',
  },
  {
    q: 'Do I need an account?',
    a: 'No. You can learn as a guest and your progress is saved on your device and synced to a guest profile when you are online. An account is optional and keeps your progress across devices.',
  },
  {
    q: 'Does it work offline?',
    a: 'Yes, once the lessons have downloaded the first time. Your answers are kept on your device and sent when you reconnect.',
  },
  {
    q: 'Is my progress a score?',
    a: 'No. Chordially shows where each objective stands (for example Practising, Mastered or Needs review) and why, built only from answers given without hints or guesses.',
  },
  {
    q: 'Has the content been reviewed?',
    a: 'The current questions are machine-checked and await human review, and the app tells you so on screen while that is the case.',
  },
  {
    q: 'Which devices does it run on?',
    a: 'Any modern browser on a phone, tablet or computer. You can install it from your browser so it opens like an app.',
  },
];

export function Landing() {
  useEffect(() => {
    document.title = 'Chordially: learn, practise and prove it';
    const meta = document.querySelector('meta[name="description"]');
    meta?.setAttribute(
      'content',
      'Short lessons, practice that explains itself and timed mock papers, with progress you can trust. Works offline. Start without an account.',
    );
  }, []);

  return (
    <div className="lp" data-app="landing">
      <a className="skip-link" href="#top">
        Skip to content
      </a>
      <header className="lp-head">
        <div className="container lp-head-in">
          <a className="logo" href="/welcome" aria-label="Chordially home">
            <LogoMark />
            <span>Chordially</span>
          </a>
          <nav aria-label="Page" className="lp-nav">
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#faq">FAQ</a>
          </nav>
          <a className="btn btn-primary" href={APP}>
            Open the app
          </a>
        </div>
      </header>

      <main id="top" tabIndex={-1}>
        <section className="lp-hero" aria-labelledby="hero-h">
          <div className="container lp-hero-in">
            <div className="lp-hero-copy">
              <p className="pill sage">Works offline · No account needed</p>
              <h1 id="hero-h">Learn it. Practise it. Know you have got it.</h1>
              <p className="lp-lead">
                Short lessons, practice that explains itself and timed mock papers, with progress
                you can trust. Calm, clear and yours to pace.
              </p>
              <div className="lp-cta">
                <a className="btn btn-primary btn-lg" href={APP}>
                  Start learning <Icon name="arrow" size="sm" />
                </a>
                <a className="btn btn-lg" href="#how">
                  See how it works
                </a>
              </div>
              <p className="small t3">
                Available now: Mathematics, Quadratic Equations. More subjects when they are
                published.
              </p>
            </div>
            <div className="lp-hero-art" aria-hidden="false">
              <img
                className="lp-shot-desk"
                src="/landing/home-desktop.jpg"
                width="1280"
                height="800"
                alt="The Chordially home screen on a computer."
                fetchPriority="high"
              />
              <img
                className="lp-shot-phone"
                src="/landing/home-mobile.jpg"
                width="780"
                height="1688"
                alt="The Chordially home screen on a phone."
              />
            </div>
          </div>
        </section>

        <section id="features" className="lp-section" aria-labelledby="features-h">
          <div className="container">
            <p className="eyebrow">What you get</p>
            <h2 id="features-h">Everything here is in the app today</h2>
            <ul className="lp-features">
              {FEATURES.map((f) => (
                <li key={f.title} className="card pad">
                  <span className={`lp-ico tone-${f.tone}`} aria-hidden="true">
                    <Icon name={f.icon} />
                  </span>
                  <h3>{f.title}</h3>
                  <p className="t2">{f.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="how" className="lp-section lp-alt" aria-labelledby="how-h">
          <div className="container">
            <p className="eyebrow">How it works</p>
            <h2 id="how-h">Three steps, at your pace</h2>
            <ol className="lp-steps">
              {STEPS.map((s) => (
                <li key={s.n}>
                  <span className="lp-step-n" aria-hidden="true">
                    {s.n}
                  </span>
                  <h3>{s.title}</h3>
                  <p className="t2">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="lp-section" aria-labelledby="see-h">
          <div className="container">
            <p className="eyebrow">See it</p>
            <h2 id="see-h">Real screens from the app</h2>
            <div className="lp-gallery">
              {SHOTS.map((s, i) => (
                <figure key={s.src} className={i % 2 ? 'rev' : ''}>
                  <img
                    src={`/landing/${s.src}.jpg`}
                    width="1280"
                    height="800"
                    alt={s.alt}
                    loading="lazy"
                  />
                  <figcaption>
                    <h3>{s.title}</h3>
                    <p className="t2">{s.text}</p>
                  </figcaption>
                </figure>
              ))}
            </div>
            <figure className="lp-phones">
              <img
                src="/landing/unit-mobile.jpg"
                width="780"
                height="1688"
                alt="A unit's lessons on a phone."
                loading="lazy"
              />
              <img
                src="/landing/switcher-mobile.jpg"
                width="780"
                height="1688"
                alt="The subject switcher open as a sheet on a phone."
                loading="lazy"
              />
              <figcaption>
                <h3>Made for a phone first</h3>
                <p className="t2">
                  Big tap targets, a clear way back, and a subject switcher that is one tap away on
                  every screen.
                </p>
              </figcaption>
            </figure>
          </div>
        </section>

        <section id="faq" className="lp-section lp-alt" aria-labelledby="faq-h">
          <div className="container lp-faq">
            <div>
              <p className="eyebrow">Questions</p>
              <h2 id="faq-h">Good to know</h2>
            </div>
            <div className="lp-faq-list">
              {FAQ.map((f) => (
                <details key={f.q}>
                  <summary>{f.q}</summary>
                  <p className="t2">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-section" aria-labelledby="final-h">
          <div className="container">
            <div className="hero-card lp-final">
              <h2 id="final-h">Ready for your first lesson?</h2>
              <p className="lp-lead">It takes a minute to start, and you do not need an account.</p>
              <div className="lp-cta lp-cta-c">
                <a className="btn btn-primary btn-lg" href={APP}>
                  Start learning <Icon name="arrow" size="sm" />
                </a>
                <a className="btn btn-lg" href={SUBJECTS}>
                  Browse subjects
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <div className="container lp-foot-in">
          <a className="logo" href="/welcome" aria-label="Chordially home">
            <LogoMark />
            <span>Chordially</span>
          </a>
          <nav aria-label="Footer">
            <a href={APP}>Open the app</a>
            <a href={SUBJECTS}>Subjects</a>
            <a href="#features">Features</a>
            <a href="#faq">FAQ</a>
          </nav>
          <p className="small t3">© Chordially. Learn, practise and prepare for exams.</p>
        </div>
      </footer>
    </div>
  );
}
