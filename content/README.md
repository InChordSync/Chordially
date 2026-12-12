# Content

Each unit is a folder: `content/<subject>/<unit>/` with `unit.json`, `lessons.json`, `items.json`,
`worked-examples.json` and `misconceptions.json`. A unit is validated by `@chordially/content-tools`
(`loadUnitSource`, `buildPack`), and served by the API only once a release has been published.

| Folder | Unit id | Status |
| --- | --- | --- |
| `mathematics/quadratic-equations` | `mathematics.quadratic-equations` | Released |
| `mathematics/linear-equations` | `mathematics.linear-equations` | Draft source, not yet released |
| `chemistry/atoms-and-the-periodic-table` | `chemistry.atoms-and-the-periodic-table` | Draft source, not yet released |
| `demo/*` | Demonstration units | Development only, never released |

Drafts are machine-checked and await human review (`statusNote` says so on screen).

## Releasing a unit

1. `node scripts/unit-source-json.mjs content/<subject>/<unit> > unit.json`
2. In Studio, sign in as staff with `content.edit` for that subject (a **new** subject such as `chemistry` needs a role
   assignment for it, or `*`), choose **Import**, and paste the file. The server validates it and creates a draft version.
3. Submit it for review. A second person with `content.review` solves the blind view, reviews, and approves.
4. Publish, then promote to staging and to production (Releases).
5. Only then add the unit to the learner build's `VITE_SUBJECTS` (set for the production build) and deploy the learner app.
   A unit listed before it is published would show as unavailable, so it is added after release, not before.
