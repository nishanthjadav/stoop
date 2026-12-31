// Modelled transportation noise at a point, from the National Transportation Noise Map of
// the US DOT Bureau of Transportation Statistics (free, no key, public domain).
//
// The newest edition is 2022 (2022 aviation and rail activity, 2023 road traffic). The metric
// is the 24-hour equivalent A-weighted sound level (LAeq) on an average day, in dBA.
//
// Limits worth knowing:
// - BTS publishes the map only as picture tiles, not as a service that answers "what is the
//   value here". Each tile is a PNG in which a colour stands for a band of sound levels, so
//   this reads the colour of the one pixel under the point. The answer is a band (for
//   example 55 to 60 dBA), never an exact level.
// - Nothing below 45 dBA is drawn. A transparent pixel means "quieter than the map records".
// - A pixel is 38 m of Web Mercator, which is about 30 m on the ground at these latitudes.
// - The model is national and simplified. BTS says it is for tracking trends and "should not
//   be used to evaluate noise levels in individual locations", so treat a band as a rough
//   indication for the block, not a measurement at the address.
// - These tiles cover the lower 48 states. Alaska and Hawaii are separate services, not read here.

import { inflateSync } from "node:zlib";
import type { Source } from "../types";
import { UpstreamError } from "./http";

const HOST = "tiles.arcgis.com";
const SERVICES = `https://${HOST}/tiles/xOi1kZaI0eWDREZv/arcgis/rest/services`;
const YEAR = 2022;
/** The deepest level the tiles are cut to. */
const ZOOM = 12;
const TILE_PX = 256;
const FLOOR_DB = 45;

/** The rectangle the lower-48 tiles cover. Inside it every tile exists, even over open sea. */
const COVERAGE = { south: 22.87, north: 51.6, west: -127.88, east: -65.35 };

const LAYERS = {
  combined: "aviation_rail_road",
  road: "road",
  aviation: "aviation",
  rail: "rail",
} as const;

export interface NoiseBand {
  /** Lower edge of the band in dBA: the level is at least this. */
  minDb: number;
  /** Upper edge of the band in dBA: the level is below this. Null for the top band, which has no upper edge. */
  maxDb: number | null;
}

/** The map's legend: the colour of a pixel, as "red,green,blue", and the band it stands for. */
const BANDS: Record<string, NoiseBand> = {
  "255,193,7": { minDb: 45, maxDb: 50 },
  "255,128,0": { minDb: 50, maxDb: 55 },
  "255,0,0": { minDb: 55, maxDb: 60 },
  "255,51,153": { minDb: 60, maxDb: 70 },
  "163,0,204": { minDb: 70, maxDb: 80 },
  "82,0,204": { minDb: 80, maxDb: 90 },
  "0,0,255": { minDb: 90, maxDb: null },
};

export interface TransportNoise {
  /** Road, aviation, and rail noise together. Null means below `floorDb`. */
  combined: NoiseBand | null;
  /** Road traffic alone. Null means below `floorDb`. */
  road: NoiseBand | null;
  /** Aircraft alone. Null means below `floorDb`. */
  aviation: NoiseBand | null;
  /** Trains alone. Null means below `floorDb`. */
  rail: NoiseBand | null;
  /** The quietest level the map records, in dBA. */
  floorDb: number;
  /** The year the model describes. */
  year: number;
  source: Source;
}

async function tile(layer: string, column: number, row: number): Promise<Buffer> {
  const url = `${SERVICES}/NTAD_Noise_${YEAR}_CONUS_${layer}/MapServer/tile/${ZOOM}/${row}/${column}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": "stoop/0.1 (address report)" },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new UpstreamError(`${HOST} did not respond: ${(error as Error).message}`);
  }
  if (!response.ok) throw new UpstreamError(`${HOST} returned ${response.status}`, response.status);
  return Buffer.from(await response.arrayBuffer());
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The colour of one pixel of a palette PNG, as "red,green,blue", or null if the pixel is transparent. */
function pixelColour(png: Buffer, x: number, y: number): string | null {
  // A renamed or withdrawn service answers 200 with a web page, so check that this is a PNG.
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new UpstreamError(`${HOST} returned something that is not a map tile`);
  }
  let width = 0;
  let bitDepth = 0;
  let palette: Buffer | null = null;
  let alphas: Buffer | null = null;
  const data: Buffer[] = [];
  for (let offset = 8; offset + 8 <= png.length; ) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      bitDepth = body[8];
      // Colour type 3 is a palette image; interlace 0 is plain top-to-bottom rows.
      if (body[9] !== 3 || body[12] !== 0 || x >= width || y >= body.readUInt32BE(4)) {
        throw new UpstreamError(`${HOST} returned a map tile in a format this cannot read`);
      }
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") alphas = body;
    else if (type === "IDAT") data.push(body);
    offset += length + 12;
  }
  if (!palette || data.length === 0) {
    throw new UpstreamError(`${HOST} returned a map tile in a format this cannot read`);
  }

  // Each row is one filter byte, then the pixels. A row is filtered against the row above
  // it, so undo the filters from the top down to the row that holds the pixel.
  const packed = inflateSync(Buffer.concat(data));
  const rowBytes = Math.ceil((width * bitDepth) / 8);
  let above = Buffer.alloc(rowBytes);
  for (let r = 0; r <= y; r++) {
    const start = r * (rowBytes + 1);
    const filter = packed[start];
    const row = Buffer.from(packed.subarray(start + 1, start + 1 + rowBytes));
    for (let i = 0; i < rowBytes; i++) {
      const left = i > 0 ? row[i - 1] : 0;
      const up = above[i];
      const upLeft = i > 0 ? above[i - 1] : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const toLeft = Math.abs(up - upLeft);
        const toUp = Math.abs(left - upLeft);
        const toUpLeft = Math.abs(left + up - 2 * upLeft);
        predicted = toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
      }
      row[i] = (row[i] + predicted) & 0xff;
    }
    above = row;
  }

  const bit = x * bitDepth;
  const index = (above[bit >> 3] >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1);
  if (alphas && index < alphas.length && alphas[index] === 0) return null;
  return `${palette[index * 3]},${palette[index * 3 + 1]},${palette[index * 3 + 2]}`;
}

function bandAt(png: Buffer, x: number, y: number): NoiseBand | null {
  const colour = pixelColour(png, x, y);
  if (colour === null) return null;
  const band = BANDS[colour];
  // An unknown colour means BTS redrew the map with a new legend: fail rather than guess.
  if (!band) throw new UpstreamError(`${HOST} returned a colour (${colour}) that is not in the noise map's legend`);
  return band;
}

/**
 * Modelled road, aviation, and rail noise at a point, each as a band of 24-hour average dBA.
 * A null band means the model puts that source below 45 dBA there, which is an answer, not a gap.
 * Returns null only when the point is outside the lower 48 states' map. Throws if a tile cannot be read.
 */
export async function transportNoise(lat: number, lng: number): Promise<TransportNoise | null> {
  const { south, north, west, east } = COVERAGE;
  if (!(lat >= south && lat <= north && lng >= west && lng <= east)) return null;

  // Standard Web Mercator tile addressing: where the point falls in the grid of tiles, in tiles.
  const tiles = 2 ** ZOOM;
  const across = ((lng + 180) / 360) * tiles;
  const down = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * tiles;
  const column = Math.floor(across);
  const row = Math.floor(down);
  const x = Math.floor((across - column) * TILE_PX);
  const y = Math.floor((down - row) * TILE_PX);

  const [combined, road, aviation, rail] = await Promise.all(
    [LAYERS.combined, LAYERS.road, LAYERS.aviation, LAYERS.rail].map(async (layer) =>
      bandAt(await tile(layer, column, row), x, y),
    ),
  );
  return {
    combined,
    road,
    aviation,
    rail,
    floorDb: FLOOR_DB,
    year: YEAR,
    source: {
      name: `US DOT National Transportation Noise Map (${YEAR})`,
      url: "https://www.bts.gov/geospatial/national-transportation-noise-map",
    },
  };
}
