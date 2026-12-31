# Stoop

Type a street address and get one score out of 100, a letter grade for each of eight topics, and the public records behind them. Covers New York, San Francisco, Boston, Chicago, Philadelphia, and Pittsburgh.

- **Report:** commute, rent, safety, neighborhood, sunlight, noise, the building's record, and nearby construction for one address.
- **Explore:** give it an office, a longest commute, a rent limit, bedrooms, and how long you are staying, and it ranks the ZIP-code areas that fit, with links to listing sites filtered to match.
- **Compare:** two addresses, or two areas, side by side.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. No keys are needed. Signing in works locally too: the sign-in link appears on the page and in the terminal.

## Data

Every figure is fetched live for the address when a report opens, then cached for a day. All of these are free and need no key:

- **City open data:** police reports, 311, building violations, permits, evictions, rat inspections.
- **Federal maps:** US DOT transportation noise, FEMA flood zones, EPA walkability.
- **Census and HUD:** what tenants pay by number of bedrooms, vacancy, income, and fair market rents.
- **Zillow Research:** typical asking rent and home value by ZIP code.
- **OpenStreetMap:** places nearby, building heights, street names.
- **Bike share:** Citi Bike, Bay Wheels, Divvy, Bluebikes, Indego, and POGOH station feeds.
- **Affordable housing:** open lotteries and waitlists from NYC Housing Connect, San Francisco DAHLIA, and Boston Metrolist.

Three files are bundled and rebuilt by a monthly GitHub workflow: Zillow rent (`npm run data:rent`), street names for autocomplete (`npm run data:streets`), and census and HUD figures (`npm run data:census`).

## Settings

Copy `.env.example` to `.env.local`. Everything is optional.

| Setting | What it switches on |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Sign in with Google. Create a "Web application" OAuth client in Google Cloud Console with the redirect URI `http://localhost:3000/sign-in/google/callback` |
| `RENTCAST_API_KEY` | Real listings in Explore, from [RentCast](https://www.rentcast.io/api). An area with a matching listing fits your budget whatever its typical rent |
| `RENTCAST_MONTHLY_LIMIT` | The most listing requests to make in a month (default 50, the free plan's allowance). RentCast bills for requests past a plan's allowance instead of refusing them, so Stoop stops itself |
| `ROUTING_CONTACT` | Real travel times from [Transitous](https://transitous.org/api/), free and with no key: transit timetables, walking, and cycling. Set it to a website or email address for your copy of Stoop, which Transitous asks every project to send. It is for open-source, non-commercial projects |
| `GOOGLE_MAPS_SERVER_KEY` | Travel times with traffic, and restaurant ratings |
| `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` | The street photo and the 3D view from the window |
| `RESEND_API_KEY`, `EMAIL_FROM` | Sign-in links sent by email |
| `DATABASE_URL` | The accounts database, a Postgres address. Left blank on your own machine, Stoop runs an embedded Postgres in `./stoop-data` |
| `APP_URL` | The site's public address, for sign-in links |
| `SOCRATA_APP_TOKEN` | A higher rate limit on three of the city data portals |

Google travel times, restaurant ratings, the 3D window view, and the start of Google sign-in have been run against live keys. Street photos inside the page need a Maps key with billing (`NEXT_PUBLIC_GOOGLE_STREET_VIEW=on`); without it the Street tab opens Google Maps. The RentCast request has only been tested against a stand-in server that returns its documented format.

## Deploying to Vercel

Vercel has no writable disk, so accounts need a hosted database. In the Vercel project, open Storage, create a Neon Postgres database, and connect it: that sets `DATABASE_URL`, and Stoop creates its tables on first use. Then set `APP_URL`, copy the other settings you use from `.env.local`, and add `https://your-site/sign-in/google/callback` to the Google OAuth client's redirect URIs.

## Code

```
src/lib/cities/    One adapter per city: crime, noise, building, construction
src/lib/sources/   Geocoding, OpenStreetMap, Zillow, Google
src/lib/topics.ts  Turns raw data into the eight graded topics
src/lib/suggest.ts Ranks areas for Explore
src/app/           The pages
```

To add a city, write a `CityAdapter` (see `src/lib/cities/nyc.ts`), register it in `src/lib/cities/index.ts`, and add it to `src/lib/cities/meta.ts` and the two scripts in `scripts/`.

```bash
npm test            # logic only, no network
npm run test:live   # every city adapter against the real public APIs
```

## Limits worth knowing

- Without a RentCast key, Explore judges rent on an estimate for the wanted size: Zillow's typical rent scaled by how that size compares in census data. Individual homes list above and below it.
- RentCast has standard leases only. For a short stay, Explore points to sublet and short-stay sites instead; no data source Stoop can use carries lease length.
- Noise complaints are usable only in New York and San Francisco. Elsewhere the grade comes from the US DOT noise map, which models road, rail, and aircraft noise and is a rough guide for one address.
- Without `ROUTING_CONTACT` or a Google key, the commute is an estimate from straight-line distance. Driving times are always an estimate unless a Google key is set, because free routing ignores traffic.
- Sunlight ignores trees, and some building heights are missing.
- Autocomplete outside New York completes street names; it does not check that the house number exists.
- Building records are deepest in New York. Each adapter's comments say what its city does not publish.

Rent figures are from Zillow Research. Map data © OpenStreetMap contributors, tiles from OpenFreeMap.
