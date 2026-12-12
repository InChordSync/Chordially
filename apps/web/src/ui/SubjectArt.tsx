import type { Art } from '../lib/subject-theme';
import { LogoMark } from './Icon';

/** Small line drawings that give each subject its own face. Decorative: the subject's name is always written out. */
export function SubjectArt({ art }: { art: Art }) {
  const common = { viewBox: '0 0 160 100', 'aria-hidden': true, focusable: false } as const;
  switch (art) {
    case 'grid':
      return (
        <svg {...common} className="art">
          <g className="art-faint">
            {[20, 40, 60, 80, 100, 120, 140].map((x) => (
              <path key={x} d={`M${x} 6v88`} />
            ))}
            {[22, 42, 62, 82].map((y) => (
              <path key={y} d={`M6 ${y}h148`} />
            ))}
          </g>
          <path className="art-line" d="M24 18C50 112 110 112 136 18" />
          <circle className="art-dot" cx="46" cy="60" r="4.5" />
          <circle className="art-dot" cx="114" cy="60" r="4.5" />
        </svg>
      );
    case 'cross':
      return (
        <svg {...common} className="art">
          <path className="art-faint" d="M18 10v80h130" />
          <path className="art-line" d="M30 78L138 22" />
          <path className="art-line art-alt" d="M30 24l108 54" />
          <path className="art-faint art-dash" d="M84 50V90M84 50H18" />
          <circle className="art-dot" cx="84" cy="50" r="5" />
        </svg>
      );
    case 'lines':
      return (
        <svg {...common} className="art">
          <path className="art-line" d="M24 26h92M24 44h112M24 62h78" />
          <path className="art-line art-alt" d="M24 80h56" />
          <path className="art-faint" d="M110 70c0-10 8-16 14-16M126 70c0-10 8-16 14-16" />
        </svg>
      );
    case 'atom':
      return (
        <svg {...common} className="art">
          <ellipse className="art-line" cx="80" cy="50" rx="52" ry="20" />
          <ellipse
            className="art-line art-alt"
            cx="80"
            cy="50"
            rx="52"
            ry="20"
            transform="rotate(60 80 50)"
          />
          <ellipse
            className="art-line"
            cx="80"
            cy="50"
            rx="52"
            ry="20"
            transform="rotate(-60 80 50)"
          />
          <circle className="art-dot" cx="80" cy="50" r="7" />
        </svg>
      );
    case 'cells':
      return (
        <svg {...common} className="art">
          <circle className="art-line" cx="58" cy="52" r="34" />
          <circle className="art-dot" cx="66" cy="48" r="9" />
          <circle className="art-line art-alt" cx="112" cy="40" r="22" />
          <circle className="art-dot art-alt" cx="116" cy="38" r="5" />
          <circle className="art-line" cx="110" cy="78" r="12" />
        </svg>
      );
    case 'vector':
      return (
        <svg {...common} className="art">
          <path className="art-faint art-dash" d="M20 82C46 20 104 8 140 40" />
          <path className="art-line" d="M24 80L132 44" />
          <path className="art-line" d="M118 36l16 6-11 12" />
          <circle className="art-dot" cx="24" cy="80" r="4.5" />
        </svg>
      );
    default:
      return (
        <svg {...common} className="art">
          <g transform="translate(48 8) scale(1.4)">
            <LogoMark />
          </g>
        </svg>
      );
  }
}
