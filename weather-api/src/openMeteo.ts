const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const TIMEOUT_MS = 5000;

export type Lang = "uk" | "en";

export interface Weather {
  city: string;
  country: string;
  temperature: number;
  unit: "C";
  observedAt: string;
}

/** The weather service failed, timed out or sent an unexpected response. */
export class UpstreamError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UpstreamError";
  }
}

interface Place {
  id: number;
  name: string;
  country: string;
  latitude: number;
  longitude: number;
  feature_code: string;
}

async function fetchJson(url: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new UpstreamError("Weather service is unreachable", { cause: error });
  }
  if (!response.ok) {
    throw new UpstreamError(`Weather service responded with ${response.status}`);
  }
  try {
    return await response.json();
  } catch (error) {
    throw new UpstreamError("Weather service sent invalid JSON", { cause: error });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** A geocoder result as sent: country may be missing (e.g. Antarctica). */
type RawPlace = Omit<Place, "country"> & { country?: unknown };

function isPlace(value: unknown): value is RawPlace {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.name === "string" &&
    typeof value.latitude === "number" &&
    typeof value.longitude === "number" &&
    typeof value.feature_code === "string"
  );
}

/**
 * Case- and diacritics-insensitive form of a place name: "París" -> "paris".
 * Only Latin letters lose their marks: in Ukrainian "ї" and "й" are letters
 * of their own, not "і" and "и" with a diacritic.
 * Apostrophe and dash variants are unified: Open-Meteo mixes ' and ’, while
 * Ukrainian spelling uses ʼ (U+02BC).
 */
export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .replace(/['‘’ʼ`´]/gu, "'")
    .replace(/[‐‑‒–—―]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

/** Populated places that no longer exist: abandoned, destroyed, historical. */
const FORMER_PLACES = new Set(["PPLQ", "PPLW", "PPLH", "PPLCH"]);

function isLivingSettlement(featureCode: string): boolean {
  return featureCode.startsWith("PPL") && !FORMER_PLACES.has(featureCode);
}

/** Cyrillic names are only found with language=uk; everything else with en. */
export function searchLanguage(city: string): Lang {
  return /\p{Script=Cyrillic}/u.test(city) ? "uk" : "en";
}

function toPlace(value: RawPlace): Place {
  return {
    id: value.id,
    name: value.name,
    country: typeof value.country === "string" ? value.country : "",
    latitude: value.latitude,
    longitude: value.longitude,
    feature_code: value.feature_code,
  };
}

/**
 * Finds a populated place whose name equals `city` exactly.
 * The geocoder also returns prefix matches ("Kyev" -> "Kyevaluki") and
 * non-settlements (mountains), so both are filtered out. 100 is the API's
 * maximum: with fewer, those can push the exact match off the list.
 */
export async function geocode(city: string): Promise<Place | null> {
  const params = new URLSearchParams({
    name: city,
    count: "100",
    language: searchLanguage(city),
    format: "json",
  });
  const data = await fetchJson(`${GEOCODING_URL}/search?${params}`);
  if (!isRecord(data)) {
    throw new UpstreamError("Unexpected geocoding response");
  }
  if (data.results === undefined) {
    return null;
  }
  if (!Array.isArray(data.results)) {
    throw new UpstreamError("Unexpected geocoding response");
  }
  const wanted = normalizeName(city);
  const match = data.results.find(
    (r): r is RawPlace =>
      isPlace(r) && isLivingSettlement(r.feature_code) && normalizeName(r.name) === wanted,
  );
  return match ? toPlace(match) : null;
}

/** Reads a place's name and country in another language. */
async function localizedPlace(id: number, lang: Lang): Promise<Place> {
  const params = new URLSearchParams({ id: String(id), language: lang });
  const data = await fetchJson(`${GEOCODING_URL}/get?${params}`);
  if (!isPlace(data)) {
    throw new UpstreamError("Unexpected geocoding response");
  }
  return toPlace(data);
}

export async function currentTemperature(
  latitude: number,
  longitude: number,
): Promise<{ temperature: number; observedAt: string }> {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: "temperature_2m",
    temperature_unit: "celsius",
    timeformat: "unixtime",
  });
  const data = await fetchJson(`${FORECAST_URL}?${params}`);
  const current = isRecord(data) ? data.current : undefined;
  if (
    !isRecord(current) ||
    typeof current.temperature_2m !== "number" ||
    typeof current.time !== "number"
  ) {
    throw new UpstreamError("Unexpected forecast response");
  }
  return {
    temperature: current.temperature_2m,
    observedAt: new Date(current.time * 1000).toISOString(),
  };
}

/**
 * Current weather for a city, or null if no such city is found.
 * `lang` translates the city and country names; without it they stay in the
 * language the city was searched in.
 */
export async function getWeather(city: string, lang?: Lang): Promise<Weather | null> {
  const found = await geocode(city);
  if (!found) {
    return null;
  }
  // A failed translation is not worth losing the weather: keep the found names.
  const translated =
    lang && lang !== searchLanguage(city)
      ? localizedPlace(found.id, lang).catch((error: unknown) => {
          console.warn("Translation of place names failed", error);
          return found;
        })
      : found;
  const [place, { temperature, observedAt }] = await Promise.all([
    translated,
    currentTemperature(found.latitude, found.longitude),
  ]);
  return { city: place.name, country: place.country, temperature, unit: "C", observedAt };
}
