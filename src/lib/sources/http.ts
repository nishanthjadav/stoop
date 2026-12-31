// Thin wrappers over fetch for the public data services Stoop reads.
// None of these cache: callers run inside `use cache` functions.

const USER_AGENT = "stoop/0.1 (address report)";

export class UpstreamError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

export async function getJson<T>(
  url: string,
  init: { headers?: Record<string, string>; timeoutMs?: number; method?: string; body?: string } = {},
): Promise<T> {
  const { headers = {}, timeoutMs = 15_000, method = "GET", body } = init;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      body,
      headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new UpstreamError(`${new URL(url).host} did not respond: ${(error as Error).message}`);
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new UpstreamError(
      `${new URL(url).host} returned ${response.status}: ${text.slice(0, 200)}`,
      response.status,
    );
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new UpstreamError(`${new URL(url).host} returned something that is not JSON`);
  }
}

type SodaParams = {
  select?: string;
  where?: string;
  group?: string;
  order?: string;
  limit?: number;
};

/**
 * Query a Socrata dataset (NYC, San Francisco and Chicago all publish through Socrata).
 * `SOCRATA_APP_TOKEN` is optional and only raises the rate limit.
 */
export async function soda<T = Record<string, string>>(
  host: string,
  dataset: string,
  params: SodaParams,
): Promise<T[]> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(`$${key}`, String(value));
  }
  const headers: Record<string, string> = {};
  if (process.env.SOCRATA_APP_TOKEN) headers["X-App-Token"] = process.env.SOCRATA_APP_TOKEN;
  // A report waits for its slowest source, so give up after 15 seconds and show the rest.
  return getJson<T[]>(`https://${host}/resource/${dataset}.json?${query}`, { headers, timeoutMs: 15_000 });
}

/** Escape a value for use inside single quotes in SoQL or SQL. */
export function sqlString(value: string): string {
  return value.replace(/'/g, "''");
}

const memoStore = new Map<string, { expires: number; value: Promise<unknown> }>();

/**
 * Remember a result in this server's memory for `ttlMs`. Used for figures that are the same
 * for every address, such as a city-wide total, so each report does not ask for them again.
 * A failed call is forgotten straight away so the next report retries it.
 */
export function memo<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = memoStore.get(key);
  if (hit && hit.expires > now) return hit.value as Promise<T>;
  const value = load();
  memoStore.set(key, { expires: now + ttlMs, value });
  value.catch(() => memoStore.delete(key));
  return value;
}

export const HOURS = 3_600_000;
