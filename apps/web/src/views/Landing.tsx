import { useEffect } from 'react';
import { Icon, Wordmark } from '../ui/Icon';
import { SubjectArt } from '../ui/SubjectArt';
import { themeFor } from '../lib/subject-theme';

/** Where "open the app" goes. The app lives at the root of this site, on its own hash routes. */
const APP = '/app/#/';
const SUBJECTS = '/app/#/subjects';

/**
 * The subjects shown here are the ones the app can show today. Mathematics is the published subject.
 * The others are demonstration units, written to show how a subject looks, and the page says so.
 */
const SUBJECT_LIST = [
  { id: 'mathematics', name: 'Mathematics', unit: 'Quadratic Equations', lessons: 7, demo: false },
  { id: 'economics', name: 'Economics', unit: 'Demand and supply', lessons: 3, demo: true },
  { id: 'english', name: 'English', unit: 'Reading comprehension', lessons: 3, demo: true },
  { id: 'biology', name: 'Biology', unit: 'Cell biology', lessons: 3, demo: true },
  { id: 'physics', name: 'Physics', unit: 'Forces and motion', lessons: 3, demo: true },
];

const LEVELS = [
  ['Subject', 'Mathematics', 'The thing you are learning. Progress is kept separately in each.'],
  ['Unit', 'Quadratic Equations', 'A coherent block of a subject, with its own objectives.'],
  ['Lesson', 'Completing the square', 'One idea, taught in steps you can pace yourself.'],
  [
    'Questions',
    'Check, then practise',
    'Every wrong answer says why it fails and what it usually means.',
  ],
] as const;

const SCREENS = [
  {
    src: 'lesson-desktop',
    tone: 'lav',
    kicker: 'Mathematics',
    title: 'A worked example you reveal one step at a time',
    text: 'The notation is typeset properly and you set the pace. The outline on the left shows where you are in the lesson.',
    alt: 'A Mathematics lesson, Completing the square, showing a worked example with its first step revealed and the lesson outline beside it.',
  },
  {
    src: 'question-desktop',
    tone: 'lav',
    kicker: 'Mathematics',
    title: 'Questions inside the lesson, kept apart from mastery',
    text: 'Checks help you learn. They do not count towards Mastered; practice does.',
    alt: 'A multiple-choice check question inside a lesson with four options.',
  },
  {
    src: 'economics-lesson-desktop',
    tone: 'peach',
    kicker: 'Economics · demonstration unit',
    title: 'The same lesson structure, set for another subject',
    text: 'Economics reads as prose with a worked example and checks. The screen takes its colour and drawings from the subject.',
    alt: 'An Economics lesson on why demand slopes downward, with the lesson outline and a paragraph of explanation.',
  },
  {
    src: 'english-lesson-desktop',
    tone: 'ochre',
    kicker: 'English · demonstration unit',
    title: 'Reading comprehension, with the text in front of you',
    text: 'A short original passage and questions about it, set in a face made for reading.',
    alt: 'An English reading comprehension lesson with a short passage.',
  },
  {
    src: 'progress-desktop',
    tone: 'sage',
    kicker: 'Progress',
    title: 'Progress that says what it is built from',
    text: 'States such as Practising, Mastered and Needs review, each with the answers behind it, and a plain note when something is still waiting to sync.',
    alt: 'The Progress screen listing objectives with their states.',
  },
];

const PRINCIPLES = [
  [
    'Lessons that show the thinking',
    'The idea, then worked examples you reveal step by step, a “your turn” you try first, and short checks. Your place is saved.',
  ],
  [
    'Practice that explains itself',
    'Answer, then see why a choice fails and the common slip behind it. A hint or a second try is saved, and marked as assisted.',
  ],
  [
    'Timed papers',
    'Sit a paper with a running clock and no feedback until you submit, then see the result by objective.',
  ],
  [
    'Progress you can trust',
    'Mastery comes from answers given without hints or guesses. It is shown as a state, not a score, and says whether it is confirmed.',
  ],
  [
    'Offline, and no account to start',
    'Install it on a phone or computer. Answers are kept on the device until they can sync. Create an account only if you want to keep progress across devices.',
  ],
] as const;

const FAQ: { q: string; a: string }[] = [
  {
    q: 'What can I learn on Chordially today?',
    a: 'Mathematics, starting with Quadratic Equations: seven lessons with practice questions and mock papers. Economics, English, Biology and Physics appear in the app as demonstration units only, written to show how those subjects look. They are labelled, they are not reviewed curriculum, and they are not part of the released app.',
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
    q: 'Who writes and releases the content?',
    a: 'Chordially Studio is the workspace where staff write lessons and questions, a second person reviews them, and a release is published. It is for staff, not learners.',
  },
  {
    q: 'Which devices does it run on?',
    a: 'Any modern browser on a phone, tablet or computer. You can install it from your browser so it opens like an app.',
  },
];

function SubjectCard({ s, position }: { s: (typeof SUBJECT_LIST)[number]; position: number }) {
  const t = themeFor(s.id, position);
  return (
    <li className={`lp-subject tone-${t.hue}`}>
      <div className="lp-subject-art" aria-hidden="true">
        <SubjectArt art={t.art} />
      </div>
      <h3>{s.name}</h3>
      <p className="t2">{s.unit}</p>
      <p className="lp-subject-meta">
        {s.demo ? (
          <span className="demo-tag">Demonstration</span>
        ) : (
          <span className="pill sage">Available now</span>
        )}
        <span className="small t3">{s.lessons} lessons</span>
      </p>
    </li>
  );
}

export function Landing() {
  useEffect(() => {
    document.title = 'Chordially: learn one subject properly';
    const meta = document.querySelector('meta[name="description"]');
    meta?.setAttribute(
      'content',
      'Short lessons, questions that explain themselves and progress that only counts what you did on your own. Works offline. Start without an account.',
    );
  }, []);

  return (
    <div className="lp" data-app="landing">
      <a className="skip-link" href="#top">
        Skip to content
      </a>
      <header className="lp-head">
        <div className="container lp-head-in">
          <Wordmark href="/" label="Chordially home" />
          <nav aria-label="Page" className="lp-nav">
            <a href="#subjects">Subjects</a>
            <a href="#how">How it works</a>
            <a href="#studio">Studio</a>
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
              <p className="lp-eyebrow">Lessons, practice and papers</p>
              <h1 id="hero-h">Learn one subject, one clear step at a time.</h1>
              <p className="lp-lead">
                Short lessons, questions that explain their answers, and progress that counts only
                what you did on your own. It works offline and you can start without an account.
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
                Mathematics is available now. Other subjects in the app are demonstration units,
                labelled as such.
              </p>
            </div>
            <div className="lp-hero-art">
              <img
                className="lp-shot-desk"
                src="/landing/explore-desktop.jpg"
                width="1280"
                height="800"
                alt="The Chordially Subjects page: cards for Mathematics, Economics, English and Biology, each with its own colour and drawing."
                fetchPriority="high"
              />
              <img
                className="lp-shot-phone"
                src="/landing/home-mobile.jpg"
                width="780"
                height="1688"
                alt="The Chordially home screen on a phone, with a suggested next lesson."
              />
            </div>
          </div>
        </section>

        <section id="subjects" className="lp-section" aria-labelledby="subjects-h">
          <div className="container">
            <p className="lp-eyebrow">Subjects</p>
            <h2 id="subjects-h">Built for any subject, not only mathematics</h2>
            <p className="lp-lead">
              Every subject has the same shape, and takes its own colour and drawings so you always
              know where you are. One subject is published today; the rest show how others will
              look.
            </p>
            <ul className="lp-subjects" aria-label="Subjects">
              {SUBJECT_LIST.map((s, i) => (
                <SubjectCard key={s.id} s={s} position={i} />
              ))}
            </ul>
          </div>
        </section>

        <section id="how" className="lp-section lp-alt" aria-labelledby="how-h">
          <div className="container lp-how">
            <div>
              <p className="lp-eyebrow">How it works</p>
              <h2 id="how-h">Subject, unit, lesson, questions</h2>
              <p className="lp-lead">
                You always know which subject you are in, which unit, and which lesson. The path at
                the top of every screen shows it.
              </p>
              <ol className="lp-levels">
                {LEVELS.map(([level, example, text], i) => (
                  <li key={level}>
                    <span className="lp-level-n" aria-hidden="true">
                      {i + 1}
                    </span>
                    <div>
                      <h3>
                        {level} <span className="lp-example">{example}</span>
                      </h3>
                      <p className="t2">{text}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <p className="lp-path" aria-hidden="true">
                Subjects / Mathematics / Quadratic Equations / Completing the square
              </p>
            </div>
            <img
              src="/landing/unit-desktop.jpg"
              width="1280"
              height="800"
              loading="lazy"
              alt="A unit page: Quadratic Equations, with its lessons listed in order, the next lesson marked, and a Start learning button."
            />
          </div>
        </section>

        <section className="lp-section" aria-labelledby="see-h">
          <div className="container">
            <p className="lp-eyebrow">Inside the app</p>
            <h2 id="see-h">Real screens, from the app itself</h2>
            <p className="lp-lead">
              These are screenshots of the running app. Screens marked as demonstration come from
              units written to show a subject, not from released curriculum.
            </p>
            <div className="lp-gallery">
              {SCREENS.map((s, i) => (
                <figure key={s.src} className={`tone-${s.tone}${i % 2 ? ' rev' : ''}`}>
                  <img
                    src={`/landing/${s.src}.jpg`}
                    width="1280"
                    height="800"
                    alt={s.alt}
                    loading="lazy"
                  />
                  <figcaption>
                    <p className="lp-kicker">{s.kicker}</p>
                    <h3>{s.title}</h3>
                    <p className="t2">{s.text}</p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section id="principles" className="lp-section lp-alt" aria-labelledby="princ-h">
          <div className="container lp-princ">
            <div>
              <p className="lp-eyebrow">What you get</p>
              <h2 id="princ-h">Everything here is in the app today</h2>
            </div>
            <ul>
              {PRINCIPLES.map(([t, text]) => (
                <li key={t}>
                  <h3>{t}</h3>
                  <p className="t2">{text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="studio" className="lp-section" aria-labelledby="studio-h">
          <div className="container lp-studio">
            <div>
              <p className="lp-eyebrow">For the people who write it</p>
              <h2 id="studio-h">Chordially Studio</h2>
              <p className="lp-lead">
                Content is written in Studio, checked by a second person and released on purpose.
                The overview shows how many versions are drafting, in review, approved and
                published, and which release is live. The console shows service health, release
                status, staff access and recent audited events, each with the period it covers.
              </p>
              <p className="small t3">
                Studio is for staff and needs a staff account with two-step verification. Learner
                numbers and progress reports are not in Studio yet, and it says so rather than
                showing figures it cannot back.
              </p>
            </div>
            <img
              src="/landing/studio-desktop.jpg"
              width="1440"
              height="900"
              loading="lazy"
              alt="The Studio overview: counts of draft, in review, approved and published versions, the list of versions and which release is live."
            />
          </div>
        </section>

        <section id="faq" className="lp-section lp-alt" aria-labelledby="faq-h">
          <div className="container lp-faq">
            <div>
              <p className="lp-eyebrow">Questions</p>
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
            <div className="lp-final">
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
          <Wordmark href="/" label="Chordially home" />
          <nav aria-label="Footer">
            <a href={APP}>Open the app</a>
            <a href={SUBJECTS}>Subjects</a>
            <a href="#how">How it works</a>
            <a href="#faq">FAQ</a>
          </nav>
          <p className="small t3">© Chordially. Learn, practise and prepare for exams.</p>
        </div>
      </footer>
    </div>
  );
}
