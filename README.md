# Stoop

Type a street address in New York, San Francisco, Boston or Chicago and get one score out of 100, a letter grade for each of eight topics, and the public records behind them.

| Topic | What it grades | Where the data comes from |
|---|---|---|
| Commute | Door-to-door time to your office | Google Routes with a key, otherwise an estimate from distance |
| Rent and price | Typical rent and home value for the ZIP code, against the city and your budget | Zillow Research |
| Safety | Reported crime per resident near the address, against the city rate | Each city's police data |
| Neighborhood | Population density, places to eat, daily needs and transit within a 10-minute walk | OpenStreetMap, US Census |
| View and light | Hours of direct sun on the shortest and longest day, allowing for neighbouring buildings | OpenStreetMap building heights |
| Noise | Noise complaints near the address, against the city rate | City 311 data (New York and San Francisco only) |
| Building | Open violations, tenant complaints, evictions and other records for the building | Each city's housing and buildings departments |
| What's coming | New buildings filed or permitted nearby | Each city's building permits |

The **Explore** page works the other way round: give it an office, a longest commute and a rent limit, and it ranks the city's ZIP-code areas that fit, graded on commute, rent, safety and what's nearby. Pick two to compare them side by side. Stoop holds no rental listings, so each area links out to current ones.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. Nothing else is needed: every data source used by default is free and needs no key.

Signing in works locally without an email service. Enter any email on the sign-in page and the link appears on the page and in the terminal.

## How the data stays current

Nothing is downloaded city-wide or stored ahead of time. When a report is opened, Stoop geocodes the address and asks each public API only for records within a few hundred metres of it, in parallel. A first lookup takes roughly 2 to 6 seconds.

- **Per address:** each result is cached for a day (places and sunlight for a week), so opening the same address again is instant and the figures are never more than a day old.
- **City-wide totals:** the totals each address is compared against are the same for everyone, so they are fetched once and reused for 12 hours.
- **Zillow rent and home values:** the one exception. Zillow publishes these monthly as large nationwide files, so `scripts/fetch-rent.mjs` trims them into `data/rent.json`. The GitHub workflow in `.github/workflows/refresh-rent.yml` re-runs it on the 18th of each month and commits the result. Run it by hand with `npm run data:rent`.
- **ZIP-code facts for Explore:** the same script records each ZIP code's population, land area, neighbourhood name and the centre of its addresses. The first run looks these up at one request a second (about six minutes); later runs reuse them.

Each topic's tab names its source and the period it covers.

## Settings

Copy `.env.example` to `.env.local` and fill in what you want. Everything is optional.

| Setting | What it switches on |
|---|---|
| `GOOGLE_MAPS_SERVER_KEY` | Real transit, bike, walking and driving times (Routes API) and restaurant ratings (Places API (New)) |
| `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` | The street photo (Maps Embed API) and the 3D view from the window (Maps JavaScript API) |
| `SOCRATA_APP_TOKEN` | A higher rate limit on the New York, San Francisco and Chicago data portals |
| `DATABASE_URL`, `DATABASE_AUTH_TOKEN` | A hosted database for accounts. Defaults to a local file, `stoop.db` |
| `RESEND_API_KEY`, `EMAIL_FROM` | Sends sign-in links by email through Resend |
| `APP_URL` | The site's public address, used in sign-in links |

The Google features were written from Google's documentation and have not been run against a live key. Check them the first time a key is added, in `src/lib/sources/google.ts` and the street and window panels in `src/app/report/ReportView.tsx`.

## Deploying to Vercel

1. Vercel has no writable disk, so accounts need a hosted database. Create a free [Turso](https://turso.tech) database and set `DATABASE_URL` (its `libsql://` address) and `DATABASE_AUTH_TOKEN`. The tables are created on first use.
2. Set `RESEND_API_KEY` and `EMAIL_FROM` so sign-in links are emailed, and `APP_URL` to the site's address.
3. Push the repository to GitHub so the monthly rent refresh can run. Its commit triggers a new deployment.
4. Per-address results are cached in memory, which a serverless host does not keep between requests. Reports stay correct but repeat lookups will be slower than locally. Next.js's `use cache: remote` with a cache handler is the fix when traffic justifies it.

## How it is put together

```
src/lib/cities/      One adapter per city (crime, noise, building, construction) plus shared city facts
src/lib/sources/     Geocoding, OpenStreetMap, Zillow data, Google, and the HTTP helpers
src/lib/topics.ts    Turns raw data into the eight graded topics and every number shown
src/lib/scoring.ts   Letter grades, the overall score and the one-line verdict
src/lib/report.ts    Loads everything for one address, each piece cached separately
src/lib/suggest.ts   Ranks a city's ZIP-code areas for the Explore page
src/lib/sun.ts       The sunlight estimate
src/lib/auth.ts      Passwordless sign-in and sessions
src/app/             The pages: home, report, explore, compare, sign-in, profile
```

To add a city, write an adapter that implements `CityAdapter` in `src/lib/types.ts` (the New York one, `src/lib/cities/nyc.ts`, is the reference), register it in `src/lib/cities/index.ts`, and add the city to `src/lib/cities/meta.ts` and `scripts/fetch-rent.mjs`.

## Tests

```bash
npm test            # scoring, address matching and other logic; no network
npm run test:live   # every city adapter against the real public APIs
npm run lint
```

## What to know about the numbers

- **Safety** compares reports with the number of people living nearby. Busy shopping and nightlife areas read higher because visitors are counted too. Police locations are approximate (block or intersection level) in every city.
- **Noise** is graded only in New York and San Francisco. Chicago logs under 1,000 noise complaints a year city-wide and Boston stopped publishing its noise category in June 2026, so neither says anything reliable about one block.
- **Sunlight** is an estimate: neighbouring buildings come from OpenStreetMap, where some heights are missing, and trees are ignored.
- **Commute** without a Google key is an estimate from straight-line distance, and says so.
- **Building records** differ by city. New York is the deepest (violations by severity, tenant complaints, evictions, bedbugs, scaffolding, managing agent). San Francisco, Chicago and Boston publish less; each adapter's comments say what is and isn't available.
- **Explore** shortlists areas on rent and an estimated commute, then grades only the best 16 on safety and what's nearby, so an area that is cheap and close always gets considered and one that is neither never does. Each area is measured around the centre of its addresses, with crime counted within 400 to 600 m of that point, which only roughly represents a large or uneven ZIP code.
- **Rent** is Zillow's typical asking rent for all home sizes in a ZIP code, not for a given number of bedrooms. A ZIP code with no figure borrows the nearest one within a mile and says so.
- **Sign-in links** work once and expire after 15 minutes. Email alerts for saved addresses are stored as a preference but not sent yet.

Rent and home-value figures are from Zillow Research. Map data is © OpenStreetMap contributors, with tiles from OpenFreeMap.
