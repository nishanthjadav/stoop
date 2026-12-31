// Builds each graded topic of a report from the raw data. Pure functions with no I/O.
// Every number shown to the reader is worked out here, alongside the score it leads to.

import { CITIES, cityDensity } from "./cities/meta";
import { curve, gradeFor, ratioScore } from "./scoring";
import { FACING_LABEL } from "./sun";
import type {
  BuildingFacts,
  CommuteResult,
  ConstructionStats,
  CrimeStats,
  Geo,
  NearbyPlaces,
  NoiseStats,
  Profile,
  RentSeries,
  Source,
  SunHours,
  Topic,
  TopicId,
  UnitSettings,
} from "./types";
import { clamp, formatDollars, formatInt, monthYear, plural, walkMinutes } from "./util";
import type { RatedFood } from "./sources/google";
import { BEDROOM_LABELS } from "./constants";
import type { MarketRents } from "./listings/rentcast";
import type { BikeShare } from "./sources/bikeshare";
import type { ZipCensus } from "./sources/census-zip";
import type { FloodZone } from "./sources/flood";
import type { FoodInspections } from "./sources/food-inspections";
import type { NoiseBand, TransportNoise } from "./sources/noise-map";
import type { Walkability } from "./sources/walkability";
import type { PlaceSummary } from "./sources/overpass";

const SQ_M_PER_SQ_MI = 2_589_988;

export const TOPIC_TITLES: Record<TopicId, string> = {
  commute: "Commute",
  rent: "Rent and price",
  safety: "Safety",
  neighborhood: "Neighborhood",
  light: "View and light",
  noise: "Noise",
  building: "Building",
  coming: "What's coming",
};

type Fact = Topic["facts"][number];

function graded(
  id: TopicId,
  score: number,
  headline: string,
  detail: string,
  facts: Fact[],
  sources: Source[],
  summary: string = headline,
): Topic {
  const rounded = Math.round(clamp(score, 0, 100));
  return {
    id,
    title: TOPIC_TITLES[id],
    status: "ok",
    score: rounded,
    grade: gradeFor(rounded),
    headline,
    detail,
    summary,
    facts,
    sources,
  };
}

function ungraded(id: TopicId, status: Topic["status"], detail: string, sources: Source[] = []): Topic {
  return { id, title: TOPIC_TITLES[id], status, score: null, grade: null, headline: null, detail, summary: null, facts: [], sources };
}

export function failed(id: TopicId): Topic {
  return ungraded(id, "error", "This couldn't be loaded just now. Reload the page to try again.");
}

function feet(metres: number): string {
  const ft = metres * 3.28084;
  return ft < 1000 ? `${formatInt(Math.round(ft / 10) * 10)} feet` : `${(ft / 5280).toFixed(1)} miles`;
}

function percent(ratio: number): string {
  return `${Math.round(Math.abs(ratio - 1) * 100)}%`;
}

function timesRate(ratio: number): string {
  return `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)} times`;
}

/** People living within `radiusM` of the address, estimated from its census tract. */
function residentsWithin(geo: Geo, radiusM: number): number {
  const perSqM = geo.tract
    ? geo.tract.population / geo.tract.landSqM
    : cityDensity(geo.city) / SQ_M_PER_SQ_MI;
  // Parks, offices and industrial tracts have few residents; never assume fewer than the city average.
  const floor = cityDensity(geo.city) / SQ_M_PER_SQ_MI;
  return Math.max(perSqM, floor) * Math.PI * radiusM * radiusM;
}

const MODE_LABEL = { transit: "transit", bike: "bike", walk: "foot", car: "car" } as const;

export function commuteTopic(commute: CommuteResult | null, profile: Profile): Topic {
  if (!profile.officeAddress || !commute) {
    return ungraded("commute", "needs-input", "Add your office address in your profile to grade the commute.");
  }
  let score = curve(commute.minutes, [
    [15, 100], [25, 92], [35, 82], [45, 70], [60, 52], [75, 35], [90, 20], [120, 5],
  ]);
  const over = commute.minutes - profile.maxMinutes;
  if (over > 0) score -= 8;
  // With several ways to travel, the commute shown is the quickest of them.
  const quickest = profile.travelModes.length > 1 ? ", your quickest way" : "";
  const how = commute.routed
    ? (commute.summary ?? `by ${MODE_LABEL[commute.mode]}`) + quickest
    : `by ${MODE_LABEL[commute.mode]}${quickest}, estimated from distance`;
  const facts: Fact[] = [
    { label: "Door to door", value: `${commute.minutes} min`, note: how },
    {
      label: "Your limit",
      value: `${profile.maxMinutes} min`,
      note: over > 0 ? `This trip is ${over} min over it.` : "This trip is within it.",
      bad: over > 0,
    },
    { label: "Distance", value: `${(commute.distanceKm * 0.621371).toFixed(1)} miles`, note: `To ${profile.officeAddress}` },
  ];
  if (!commute.routed) {
    facts.push({
      label: "How this was worked out",
      value: "Estimate",
      note: "Based on straight-line distance, not a real route or timetable.",
    });
  }
  return graded("commute", score, `${commute.minutes} min`, `to your office ${how}`, facts, [
    commute.source ?? { name: commute.routed ? "Google Routes" : "Stoop estimate from distance" },
  ]);
}

function latest(series: [string, number][]): number | null {
  return series.length ? series[series.length - 1][1] : null;
}

/** Fractional change over the last 12 months of a monthly series. */
function yearChange(series: [string, number][]): number | null {
  if (series.length < 13) return null;
  const now = series[series.length - 1][1];
  const then = series[series.length - 13][1];
  return then > 0 ? now / then - 1 : null;
}

function changeText(change: number): string {
  const pct = Math.abs(change * 100);
  if (pct < 0.5) return "flat over the last year";
  return `${change > 0 ? "up" : "down"} ${pct.toFixed(pct < 10 ? 1 : 0)}% in a year`;
}

const MORTGAGE_RATE = 0.065;

/** Monthly principal and interest on a 30-year loan for 80% of the price. */
function mortgagePayment(price: number): number {
  const loan = price * 0.8;
  const monthly = MORTGAGE_RATE / 12;
  return (loan * monthly) / (1 - (1 + monthly) ** -360);
}

/** Optional findings that add facts to the rent topic when their source answered. */
export interface RentExtras {
  /** Median asking rents by bedroom count for the ZIP code, from a listings service. */
  market?: MarketRents | null;
  /**
   * A rent for the wanted home size worked out another way (an estimate from census size
   * ratios, or the middle of matching listings), with a sentence saying how.
   */
  sized?: { rent: number; label: string; note: string } | null;
  /** What tenants pay now and HUD's benchmark, for the facts list. */
  census?: { entry: ZipCensus; survey: string; hudYear: number | null } | null;
}

export function rentTopic(
  series: RentSeries | null,
  geo: Geo,
  profile: Profile,
  unit: UnitSettings,
  extras: RentExtras = {},
): Topic {
  const cityName = CITIES[geo.city].name;
  const source: Source = { name: "Zillow Research", url: "https://www.zillow.com/research/data/" };
  const size = BEDROOM_LABELS[profile.bedrooms].toLowerCase();
  // The asking rent for the size of home the person wants, when a listings service has it.
  // Three bedrooms stands for three or more, so the smallest of those sizes is used.
  const sized = extras.market?.byBedroom.find((row) =>
    profile.bedrooms >= 3 ? row.bedrooms >= 3 : row.bedrooms === profile.bedrooms,
  );
  const rent = series ? latest(series.rent) : null;
  if (!series || rent === null) {
    return ungraded(
      "rent",
      "unavailable",
      geo.zip ? `Zillow publishes no rent figure for ZIP code ${geo.zip}.` : "No ZIP code was found for this address.",
      [source],
    );
  }
  const cityRent = latest(series.cityRent);
  const change = yearChange(series.rent);
  const cityChange = yearChange(series.cityRent);
  const wanted = sized?.median ?? extras.sized?.rent ?? null;
  const compared = unit.askingRent ?? wanted ?? rent;
  const reference = profile.rentMax ?? cityRent ?? rent;
  let score = 100 - (compared / reference - 0.8) * 100;
  if (change !== null && cityChange !== null) score -= clamp((change - cityChange) * 150, -8, 8);

  const borrowed = geo.zip !== null && geo.zip !== series.zip;
  const facts: Fact[] = [
    {
      label: `Typical rent in ${series.zip}`,
      value: formatDollars(rent),
      note:
        `All home sizes${change !== null ? `, ${changeText(change)}` : ""}.` +
        (borrowed ? ` Zillow has no figure for ${geo.zip}, so this is the nearest ZIP code that has one.` : ""),
    },
  ];
  if (sized && extras.market) {
    facts.push({
      label: `Median asking rent, ${size}`,
      value: formatDollars(sized.median),
      note: `Across ${plural(sized.listings, "listing")} in ${extras.market.zip} now, from ${extras.market.source.name}.`,
    });
  }
  if (!sized && extras.sized) {
    facts.push({ label: extras.sized.label, value: formatDollars(extras.sized.rent), note: extras.sized.note });
  }
  if (cityRent !== null) {
    facts.push({
      label: `Typical rent in ${cityName}`,
      value: formatDollars(cityRent),
      note: cityChange !== null ? `${changeText(cityChange)[0].toUpperCase()}${changeText(cityChange).slice(1)}.` : undefined,
    });
  }
  if (unit.askingRent) {
    // Against homes of the same size when that is known, otherwise against all sizes.
    const ratio = unit.askingRent / (wanted ?? rent);
    const benchmark = sized
      ? `median for a ${size} here`
      : wanted
        ? `estimate for a ${size} here`
        : "typical rent here";
    facts.push({
      label: "This listing",
      value: formatDollars(unit.askingRent),
      note:
        Math.abs(ratio - 1) < 0.03
          ? `In line with the ${benchmark}.`
          : `${percent(ratio)} ${ratio > 1 ? "above" : "below"} the ${benchmark}.`,
      bad: ratio > 1.1,
    });
  }
  if (profile.rentMax) {
    const overBudget = compared - profile.rentMax;
    facts.push({
      label: "Your budget",
      value: `Up to ${formatDollars(profile.rentMax)}`,
      note: overBudget > 0 ? `${formatDollars(overBudget)} a month over it.` : "Within it.",
      bad: overBudget > 0,
    });
  }
  const value = latest(series.homeValue);
  if (value !== null) {
    const valueChange = yearChange(series.homeValue);
    facts.push({
      label: `Typical home value in ${series.zip}`,
      value: value >= 1_000_000 ? `$${(value / 1_000_000).toFixed(2)}m` : formatDollars(value),
      note: `${valueChange !== null ? `${changeText(valueChange)[0].toUpperCase()}${changeText(valueChange).slice(1)}. ` : ""}About ${formatDollars(mortgagePayment(value))} a month to buy, with 20% down at ${(MORTGAGE_RATE * 100).toFixed(1)}% over 30 years.`,
    });
  }
  const census = extras.census;
  if (census) {
    const index = Math.min(profile.bedrooms, 3);
    const paid = census.entry.rentByBedroom[index];
    if (paid !== null) {
      const atCeiling = census.entry.topCoded?.rentByBedroom?.includes(index);
      facts.push({
        label: `What tenants pay now, ${size}`,
        value: `${formatDollars(paid)}${atCeiling ? " or more" : ""}`,
        note: `Median rent with utilities among current tenants in ${series.zip}, ${census.survey}. New leases usually cost more.`,
      });
    }
    const benchmark = census.entry.hud?.[index];
    if (benchmark) {
      facts.push({
        label: `HUD fair market rent, ${size}`,
        value: formatDollars(benchmark),
        note: `What HUD expects a modest ${size} to cost with utilities${census.hudYear ? `, fiscal year ${census.hudYear}` : ""}. Housing vouchers are set against it.`,
      });
    }
    if (census.entry.vacancyRate !== null) {
      const renters = census.entry.renterShare;
      facts.push({
        label: "Rentals standing empty",
        value: `${(census.entry.vacancyRate * 100).toFixed(1)}%`,
        note: renters !== null ? `${Math.round(renters * 100)}% of homes in ${series.zip} are rented.` : undefined,
      });
    }
    if (census.entry.rentBurdenedShare !== null) {
      const income = census.entry.medianIncome;
      facts.push({
        label: "Renters stretched by rent",
        value: `${Math.round(census.entry.rentBurdenedShare * 100)}%`,
        note:
          "Pay 30% or more of their income in rent." +
          (income !== null
            ? ` Median household income is ${formatDollars(income)}${census.entry.topCoded?.medianIncome ? " or more" : ""} a year.`
            : ""),
      });
    }
  }
  const detail = sized
    ? `median asking rent for a ${size} in ${series.zip}`
    : wanted
      ? `estimated for a ${size} in ${series.zip}`
      : `typical rent in ${series.zip}${change !== null ? `, ${changeText(change)}` : ""}`;
  return graded(
    "rent",
    score,
    formatDollars(compared),
    unit.askingRent ? "asked for this listing" : detail,
    facts,
    [
      source,
      ...(sized && extras.market ? [extras.market.source] : []),
      ...(census
        ? [
            { name: "US Census Bureau, American Community Survey", url: "https://www.census.gov/programs-surveys/acs" },
            { name: "HUD Small Area Fair Market Rents", url: "https://www.huduser.gov/portal/datasets/fmr/smallarea/index.html" },
          ]
        : []),
    ],
    `${formatDollars(compared)} ${unit.askingRent ? "asked" : sized ? `median for a ${size}` : wanted ? `estimated for a ${size}` : "typical rent"}`,
  );
}

export function safetyTopic(crime: CrimeStats | null, geo: Geo): Topic {
  if (!crime) return ungraded("safety", "unavailable", `${CITIES[geo.city].name} doesn't publish crime reports by location.`);
  const meta = CITIES[geo.city];
  const localRate = crime.nearby / residentsWithin(geo, crime.radiusM);
  const cityRate = crime.cityTotal / meta.population;
  const ratio = cityRate > 0 ? localRate / cityRate : 1;
  let headline: string;
  let summary: string;
  if (Math.abs(ratio - 1) < 0.05) {
    headline = "Average";
    summary = "About the city average";
  } else if (ratio >= 2) {
    headline = `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}×`;
    summary = `${timesRate(ratio)} the city average`;
  } else {
    headline = `${ratio < 1 ? "−" : "+"}${percent(ratio)}`;
    summary = `${percent(ratio)} ${ratio < 1 ? "below" : "above"} the city average`;
  }

  let trend = "";
  if (crime.nearbyPrevious && crime.nearbyPrevious > 0) {
    const change = crime.nearby / crime.nearbyPrevious - 1;
    trend = Math.abs(change) < 0.03 ? ", level with a year earlier" : `, ${change < 0 ? "down" : "up"} ${Math.round(Math.abs(change) * 100)}% on a year earlier`;
  }
  const facts: Fact[] = [
    {
      label: `Reports within ${feet(crime.radiusM)}`,
      value: formatInt(crime.nearby),
      note: `${crime.periodLabel}.`,
    },
  ];
  if (crime.nearbyPrevious !== null) {
    facts.push({ label: "Same period a year earlier", value: formatInt(crime.nearbyPrevious) });
  }
  for (const category of crime.categories.slice(0, 4)) {
    facts.push({ label: category.label, value: formatInt(category.count) });
  }
  facts.push({
    label: "How to read this",
    value: "Per resident",
    note: "Reports are compared with the number of people living nearby. Busy shopping and nightlife areas read higher because visitors are counted too.",
  });
  return graded(
    "safety",
    ratioScore(ratio, 40),
    headline,
    `reported crime per resident against the ${meta.name} average${trend}`,
    facts,
    [crime.source],
    summary,
  );
}

/** A band from the transport noise map in words. Null means quieter than the map records. */
function bandText(band: NoiseBand | null, floorDb: number): string {
  if (!band) return `Under ${floorDb} dB`;
  return band.maxDb === null ? `${band.minDb} dB or more` : `${band.minDb} to ${band.maxDb} dB`;
}

/**
 * A score for modelled transport noise, averaged over 24 hours. Health guidance puts the
 * start of harm from road noise in the low 50s, and 65 to 70 is beside a main road.
 */
function transportNoiseScore(band: NoiseBand | null): number {
  if (!band) return 92;
  if (band.minDb < 50) return 84;
  if (band.minDb < 55) return 74;
  if (band.minDb < 60) return 62;
  if (band.minDb < 70) return 45;
  return band.minDb < 80 ? 25 : 10;
}

function transportNoiseFact(transport: TransportNoise): Fact {
  const parts: [string, NoiseBand | null][] = [
    ["road traffic", transport.road],
    ["aircraft", transport.aviation],
    ["trains", transport.rail],
  ];
  const loudest = parts.filter(([, band]) => band).sort((a, b) => b[1]!.minDb - a[1]!.minDb)[0];
  return {
    label: "Traffic, rail, and aircraft noise",
    value: bandText(transport.combined, transport.floorDb),
    note:
      `Modelled 24-hour average for ${transport.year}, from the US DOT noise map` +
      `${loudest ? `, mostly ${loudest[0]}` : ""}. A rough guide for a single address.`,
    bad: (transport.combined?.minDb ?? 0) >= 60,
  };
}

export function noiseTopic(
  noise: NoiseStats | null,
  places: NearbyPlaces | null,
  geo: Geo,
  transport: TransportNoise | null = null,
): Topic {
  const barsNear = places ? places.places.filter((p) => p.kind === "bar" && p.distanceM <= 150).length : 0;
  const barsFact: Fact | null = places
    ? {
        label: "Bars and clubs within 500 feet",
        value: String(barsNear),
        note: barsNear > 0 ? "Late-night venues this close often mean noise after midnight." : undefined,
        bad: barsNear >= 2,
      }
    : null;
  const osm = { name: "OpenStreetMap", url: "https://www.openstreetmap.org" };
  if (!noise) {
    if (!transport) {
      return ungraded(
        "noise",
        "unavailable",
        `${CITIES[geo.city].name} doesn't publish noise complaints in enough detail to grade one block.`,
      );
    }
    // No usable complaint data: grade on the modelled noise from roads, trains, and aircraft.
    const level = bandText(transport.combined, transport.floorDb);
    return graded(
      "noise",
      transportNoiseScore(transport.combined) - Math.min(10, barsNear * 3),
      level.replace(" to ", "–").replace(" dB", ""),
      `dB of traffic, rail, and aircraft noise on a 24-hour average; ${CITIES[geo.city].name} publishes no usable complaint data`,
      barsFact ? [transportNoiseFact(transport), barsFact] : [transportNoiseFact(transport)],
      places ? [transport.source, osm] : [transport.source],
      `${level} of transport noise`,
    );
  }
  const meta = CITIES[geo.city];
  const localRate = noise.nearby / residentsWithin(geo, noise.radiusM);
  const cityRate = noise.cityTotal / meta.population;
  const ratio = cityRate > 0 ? localRate / cityRate : 1;
  const complaintScore = ratioScore(ratio, 30, 78);
  // Complaints say how neighbours behave; the noise map says what the street itself sounds like.
  const blended = transport ? complaintScore * 0.65 + transportNoiseScore(transport.combined) * 0.35 : complaintScore;
  const score = blended - Math.min(10, barsNear * 3);
  const comparison =
    Math.abs(ratio - 1) < 0.1
      ? "about the city rate"
      : ratio > 1
        ? `${timesRate(ratio)} the city rate`
        : `${percent(ratio)} below the city rate`;
  const facts: Fact[] = [
    { label: `Complaints within ${feet(noise.radiusM)}`, value: formatInt(noise.nearby), note: `In ${noise.periodLabel}.` },
    ...noise.categories.slice(0, 4).map((c) => ({ label: c.label, value: formatInt(c.count) })),
  ];
  if (transport) facts.push(transportNoiseFact(transport));
  if (barsFact) facts.push(barsFact);
  return graded(
    "noise",
    score,
    formatInt(noise.nearby),
    `${noise.nearby === 1 ? "complaint" : "complaints"} nearby in ${noise.periodLabel}, ${comparison}`,
    facts,
    [noise.source, ...(transport ? [transport.source] : []), ...(places ? [osm] : [])],
    plural(noise.nearby, "noise complaint"),
  );
}

/** Optional findings that add facts to the neighborhood topic when their source answered. */
export interface NeighborhoodExtras {
  bikes?: BikeShare | null;
  walk?: Walkability | null;
  food?: FoodInspections | null;
}

export function neighborhoodTopic(
  geo: Geo,
  summary: PlaceSummary | null,
  rated: RatedFood | null,
  extras: NeighborhoodExtras = {},
): Topic {
  if (!summary) return failed("neighborhood");
  const { bikes, walk, food: inspections } = extras;
  const { food, supermarket, pharmacy, park, station, laundry } = summary;
  type Near = PlaceSummary["supermarket"];
  const mins = (p: Near) => (p ? walkMinutes(p.distanceM) : null);

  let score = 35 + Math.min(25, food / 3);
  const s = mins(supermarket);
  score += s === null ? 0 : s <= 5 ? 12 : 8;
  score += mins(pharmacy) === null ? 0 : 6;
  const p = mins(park);
  score += p === null ? 0 : p <= 5 ? 10 : 7;
  const t = mins(station);
  score += t === null ? 0 : t <= 5 ? 12 : 8;

  const away = (place: Near, none: string) =>
    place ? `${mins(place)} min walk${place.name ? `, ${place.name}` : ""}` : none;
  const facts: Fact[] = [];
  if (geo.tract) {
    const density = (geo.tract.population / geo.tract.landSqM) * SQ_M_PER_SQ_MI;
    const ratio = density / cityDensity(geo.city);
    facts.push({
      label: "Population density",
      value: `${formatInt(Math.round(density / 100) * 100)} per sq mile`,
      note:
        Math.abs(ratio - 1) < 0.15
          ? `About the ${CITIES[geo.city].name} average, for the blocks around this address.`
          : `${ratio > 1 ? `${timesRate(ratio)} the` : `${percent(ratio)} below the`} ${CITIES[geo.city].name} average, for the blocks around this address.`,
    });
  }
  facts.push({ label: "Places to eat", value: String(food), note: "Restaurants and cafes within a 10-minute walk." });
  if (rated) {
    facts.push({
      label: "Highly rated",
      value: `${rated.highlyRated} of ${rated.sampled}`,
      note: "Of the most popular restaurants nearby, the number rated 4.5 or higher on Google.",
    });
  }
  if (inspections && inspections.inspected >= 5) {
    const share = inspections.top / inspections.inspected;
    const city = inspections.cityTopShare;
    facts.push({
      label: "Restaurant inspections",
      value: `${Math.round(share * 100)}% with the best result`,
      note:
        `${inspections.top} of ${inspections.inspected} restaurants within ${feet(inspections.radiusM)} ` +
        `have ${inspections.topLabel} at their latest health inspection (${inspections.periodLabel})` +
        `${city !== null ? `, against ${Math.round(city * 100)}% across the city` : ""}. ` +
        `${inspections.poor} have ${inspections.poorLabel}.`,
      bad: city !== null && share < city - 0.15,
    });
  }
  facts.push(
    { label: "Supermarket", value: away(supermarket, "None within a 10-minute walk"), bad: !supermarket },
    { label: "Pharmacy", value: away(pharmacy, "None within a 10-minute walk") },
    { label: "Park", value: away(park, "None within a 10-minute walk") },
    { label: "Rail or subway", value: away(station, "None within a 10-minute walk"), bad: !station },
  );
  if (laundry) facts.push({ label: "Laundromat", value: away(laundry, "") });
  if (walk) {
    facts.push({
      label: "Walkability",
      value: `${walk.index.toFixed(1)} of 20`,
      note: `${walk.label} on the EPA's national index, which weighs street layout, transit, and the mix of homes and jobs (${walk.year}).`,
    });
  }
  if (bikes) {
    facts.push({
      label: `${bikes.system} bike share`,
      value:
        bikes.nearestM === null ? "No dock within a mile" : `Nearest dock ${walkMinutes(bikes.nearestM)} min walk`,
      note:
        bikes.nearestM === null
          ? undefined
          : `${bikes.nearestName}. ${plural(bikes.nearby, "dock")} within a 5-minute walk.`,
    });
  }

  const detailParts = [`${food === 1 ? "place" : "places"} to eat within a 10-minute walk`];
  if (supermarket) detailParts.push(`supermarket ${mins(supermarket)} min away`);
  return graded(
    "neighborhood",
    score,
    formatInt(food),
    detailParts.join(", "),
    facts,
    [
      { name: "OpenStreetMap", url: "https://www.openstreetmap.org" },
      { name: "US Census 2020", url: "https://www.census.gov" },
      ...(rated ? [{ name: "Google Places" }] : []),
      ...(inspections && inspections.inspected >= 5 ? [inspections.source] : []),
      ...(walk ? [walk.source] : []),
      ...(bikes ? [bikes.source] : []),
    ],
    plural(food, "place to eat", "places to eat"),
  );
}

export function lightTopic(sun: SunHours | null, unit: UnitSettings): Topic {
  if (!unit.floor || !unit.facing) {
    return ungraded("light", "needs-input", "Add the floor and the direction the windows face to estimate sunlight.");
  }
  if (!sun) return failed("light");
  const score = curve(sun.december, [[0, 35], [1, 55], [2, 68], [3, 78], [4, 86], [5, 92], [6, 96]]) +
    (sun.june >= 6 ? 2 : sun.june < 2 ? -4 : 0);
  const facts: Fact[] = [
    {
      label: "Shortest day",
      value: `${sun.december} h of direct sun`,
      note: sun.decemberWindow ? `Roughly ${sun.decemberWindow} on December 21.` : "No direct sun reaches this window on December 21.",
      bad: sun.december < 1,
    },
    { label: "Longest day", value: `${sun.june} h of direct sun`, note: "On June 21." },
    {
      label: "How this was worked out",
      value: "Estimate",
      note: `Sun position for a floor-${unit.floor} window facing ${FACING_LABEL[unit.facing]}, blocked by neighbouring buildings at the heights recorded in OpenStreetMap. Trees are ignored and some building heights are missing.`,
    },
  ];
  return graded(
    "light",
    score,
    `${sun.december} h`,
    `of direct sun in December, ${sun.june} h in June, facing ${FACING_LABEL[unit.facing]}`,
    facts,
    [{ name: "OpenStreetMap building heights", url: "https://www.openstreetmap.org" }],
    `${sun.december} h of December sun`,
  );
}

const FLOOD_WORDS: Record<FloodZone["risk"], string> = {
  high: "In the floodplain FEMA gives a 1% chance of flooding each year",
  moderate: "In the area FEMA gives a 0.2% chance of flooding each year",
  minimal: "Outside FEMA's mapped floodplains",
  undetermined: "FEMA has not studied the flood hazard here",
};

export function buildingTopic(facts: BuildingFacts | null, geo: Geo, flood: FloodZone | null = null): Topic {
  if (!facts) return ungraded("building", "unavailable", `${CITIES[geo.city].name} doesn't publish building records Stoop can read.`);
  const known = facts.openIssues !== null;
  if (!known && facts.yearBuilt === null && facts.notes.every((n) => !n.bad)) {
    return ungraded(
      "building",
      "unavailable",
      facts.notes[0]?.value ?? "No city records were found for this building.",
      facts.sources,
    );
  }
  const open = facts.openIssues ?? 0;
  const serious = facts.seriousIssues ?? 0;
  const perHome = open / Math.max(facts.units ?? 4, 1);
  let score = 92 - Math.min(45, perHome * 30) - Math.min(25, serious * 2.5);
  score -= Math.min(18, facts.notes.filter((n) => n.bad).length * 6);
  if (flood) score -= flood.risk === "high" ? 10 : flood.risk === "moderate" ? 3 : 0;

  const singular = facts.issueLabel.replace(/s$/, "");
  const issueWords = open === 1 ? singular : facts.issueLabel;
  const summary = known
    ? open === 0
      ? `No ${facts.issueLabel}`
      : `${formatInt(open)} ${issueWords}`
    : "No violation record";
  const headline = known ? formatInt(open) : "–";
  const detailParts: string[] = [];
  if (known) detailParts.push(issueWords);
  if (known && open > 0) detailParts.push(serious > 0 ? `${serious} of them serious` : "none serious");
  if (facts.yearBuilt) detailParts.push(`built ${facts.yearBuilt}`);
  if (facts.units) detailParts.push(plural(facts.units, "home"));

  const rows: Fact[] = [];
  if (known) {
    rows.push({
      label: facts.issueLabel[0].toUpperCase() + facts.issueLabel.slice(1),
      value: formatInt(open),
      note: open > 0 ? (serious > 0 ? `${serious} classed as serious.` : "None classed as serious.") : undefined,
      bad: serious > 0,
    });
  }
  for (const note of facts.notes) rows.push({ label: note.label, value: note.value, bad: note.bad });
  if (facts.yearBuilt) rows.push({ label: "Built", value: String(facts.yearBuilt) });
  if (facts.floors) rows.push({ label: "Floors", value: String(facts.floors) });
  if (facts.units) rows.push({ label: "Homes", value: formatInt(facts.units) });
  if (facts.owner) rows.push({ label: "Owner on record", value: facts.owner });
  if (flood) {
    rows.push({
      label: "Flood zone",
      value: FLOOD_WORDS[flood.risk],
      note: `FEMA zone ${flood.zone}. Lenders require flood insurance in the 1% floodplain, and ground floors there flood first.`,
      bad: flood.risk === "high",
    });
  }
  return graded(
    "building",
    score,
    headline,
    detailParts.join(", ") || "from city records",
    rows,
    flood ? [...facts.sources, flood.source] : facts.sources,
    summary,
  );
}

export function comingTopic(construction: ConstructionStats | null, geo: Geo): Topic {
  if (!construction) {
    return ungraded("coming", "unavailable", `${CITIES[geo.city].name} doesn't publish building permits Stoop can read.`);
  }
  const { projects } = construction;
  let score = 96;
  for (const project of projects) {
    const tall = (project.stories ?? 0) >= 8;
    const mid = (project.stories ?? 0) >= 4;
    if (project.distanceM <= 60) score -= tall ? 40 : mid ? 28 : 18;
    else if (project.distanceM <= 150) score -= tall ? 14 : 9;
    else score -= 5;
  }
  score = Math.max(15, score);
  const facts: Fact[] = projects.slice(0, 8).map((project) => ({
    label: project.label,
    value: `${feet(project.distanceM)} away`,
    note: [
      project.address,
      project.filed ? `filed ${monthYear(new Date(project.filed))}` : null,
      project.status,
    ]
      .filter(Boolean)
      .join(" · "),
    bad: project.distanceM <= 60,
  }));
  if (projects.length === 0) {
    return graded(
      "coming",
      score,
      "0",
      `new buildings ${construction.sinceLabel} within ${feet(construction.radiusM)}`,
      [{ label: "New buildings nearby", value: "None", note: `Permits ${construction.sinceLabel}.` }],
      [construction.source],
      "Nothing filed nearby",
    );
  }
  const first = projects[0];
  return graded(
    "coming",
    score,
    String(projects.length),
    `${projects.length === 1 ? "new building" : "new buildings"} ${construction.sinceLabel}, the nearest ${feet(first.distanceM)} away`,
    facts,
    [construction.source],
    plural(projects.length, "new building"),
  );
}
