import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as server from "../src/openMeteo.js";

/** What both copies of the Open-Meteo client export and these tests use. */
type Client = Pick<typeof server, "getWeather" | "normalizeName" | "searchLanguage" | "UpstreamError">;

// The page's copy (plain JS, so loaded by URL); it must behave like the server's.
const browser = (await import(pathToFileURL("public/weather.js").href)) as Client;

// Trimmed copies of real Open-Meteo responses (2026-12-15).
const KYIV_EN = {
  results: [
    { id: 703448, name: "Kyiv", latitude: 50.45466, longitude: 30.5238, feature_code: "PPLC", country: "Ukraine" },
    { id: 7535942, name: "Kyivskyi", latitude: 50.4, longitude: 30.6, feature_code: "PPLX", country: "Ukraine" },
  ],
  generationtime_ms: 0.15,
};
const KYIV_UK = {
  results: [
    { id: 703448, name: "Київ", latitude: 50.45466, longitude: 30.5238, feature_code: "PPLC", country: "Україна" },
  ],
};
const KYEV_PREFIX = {
  results: [
    { id: 189852, name: "Kyevaluki", latitude: -1.39904, longitude: 37.35778, feature_code: "PPL", country: "Kenya" },
  ],
};
const LONDO_MOUNTAIN = {
  results: [
    { id: 1, name: "Londo", latitude: 30, longitude: 70, feature_code: "MT", country: "Pakistan" },
  ],
};
const PARIS_EN = {
  results: [
    { id: 2988507, name: "Paris", latitude: 48.85341, longitude: 2.3488, feature_code: "PPLC", country: "France" },
  ],
};
const PARIS_UK_BY_ID = {
  id: 2988507, name: "Париж", latitude: 48.85341, longitude: 2.3488, feature_code: "PPLC", country: "Франція",
};
const PANAMA_PARIS = {
  results: [
    { id: 3, name: "París", latitude: 8.05, longitude: -80.6, feature_code: "PPLA3", country: "Panama" },
  ],
};
const NOT_FOUND = { generationtime_ms: 0.09 };
const FORECAST = {
  current_units: { time: "unixtime", interval: "seconds", temperature_2m: "°C" },
  current: { time: 1797340500, interval: 900, temperature_2m: -1.8 },
};

type Route = [match: string, body: unknown, status?: number];

/** Replaces global fetch: the first route whose text occurs in the URL answers. */
function mockFetch(...routes: Route[]) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    const route = routes.find(([match]) => url.includes(match));
    if (!route) throw new Error(`Unexpected request: ${url}`);
    const [, body, status = 200] = route;
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const calledUrls = (fetchMock: ReturnType<typeof mockFetch>) =>
  fetchMock.mock.calls.map(([input]) => decodeURIComponent(String(input)));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each([
  ["server (src/openMeteo.ts)", server],
  ["browser (public/weather.js)", browser],
])("%s", (_name, { getWeather, normalizeName, searchLanguage, UpstreamError }) => {
  describe("normalizeName / searchLanguage", () => {
    it("ignores case and diacritics", () => {
      expect(normalizeName(" París ")).toBe("paris");
      expect(normalizeName("Київ")).toBe("київ");
    });

    it("treats all apostrophe variants as the same", () => {
      // Open-Meteo mixes ' (U+0027) and ’ (U+2019); Ukrainian spelling uses ʼ (U+02BC).
      const ascii = normalizeName("Кам'янське");
      expect(normalizeName("Кам’янське")).toBe(ascii);
      expect(normalizeName("Камʼянське")).toBe(ascii);
    });

    it("treats dash variants and repeated spaces as the same", () => {
      expect(normalizeName("Ivano–Frankivsk")).toBe(normalizeName("Ivano-Frankivsk"));
      expect(normalizeName("New   York")).toBe(normalizeName("New York"));
    });

    it("keeps Ukrainian ї and й distinct from і and и", () => {
      expect(normalizeName("Київ")).not.toBe(normalizeName("Киів"));
      expect(normalizeName("Мирний")).not.toBe(normalizeName("Мирнии"));
    });

    it("searches Cyrillic names in Ukrainian", () => {
      expect(searchLanguage("Київ")).toBe("uk");
      expect(searchLanguage("Kyiv")).toBe("en");
    });
  });

  describe("getWeather", () => {
    it("returns the weather of an exactly matching city", async () => {
      const fetchMock = mockFetch(["/search?", KYIV_EN], ["/forecast?", FORECAST]);

      await expect(getWeather("Kyiv")).resolves.toEqual({
        city: "Kyiv",
        country: "Ukraine",
        temperature: -1.8,
        unit: "C",
        observedAt: "2026-12-15T13:15:00.000Z",
      });
      const [search, forecast] = calledUrls(fetchMock);
      expect(search).toContain("name=Kyiv");
      expect(search).toContain("language=en");
      expect(forecast).toContain("latitude=50.45466");
      expect(forecast).toContain("timeformat=unixtime");
    });

    it("returns null when the geocoder finds nothing", async () => {
      mockFetch(["/search?", NOT_FOUND]);
      await expect(getWeather("Qwxzzzyville")).resolves.toBeNull();
    });

    it("rejects prefix matches", async () => {
      mockFetch(["/search?", KYEV_PREFIX]);
      await expect(getWeather("Kyev")).resolves.toBeNull();
    });

    it("rejects places that are not settlements", async () => {
      mockFetch(["/search?", LONDO_MOUNTAIN]);
      await expect(getWeather("Londo")).resolves.toBeNull();
    });

    it.each(["PPLQ", "PPLW", "PPLH", "PPLCH"])(
      "skips abandoned or historical places (%s)",
      async (featureCode) => {
        mockFetch(
          [
            "/search?",
            {
              results: [
                { id: 1, name: "Kyiv", latitude: 1, longitude: 1, feature_code: featureCode, country: "Old" },
                { id: 703448, name: "Kyiv", latitude: 50.45466, longitude: 30.5238, feature_code: "PPLC", country: "Ukraine" },
              ],
            },
          ],
          ["/forecast?", FORECAST],
        );
        await expect(getWeather("Kyiv")).resolves.toMatchObject({ country: "Ukraine" });
      },
    );

    it("asks the geocoder for 100 results so an exact match is not cut off", async () => {
      const fetchMock = mockFetch(["/search?", NOT_FOUND]);
      await getWeather("Kyiv");
      expect(calledUrls(fetchMock)[0]).toContain("count=100");
    });

    it("matches a name typed with another apostrophe", async () => {
      mockFetch(
        [
          "/search?",
          {
            results: [
              { id: 709932, name: "Кам'янське", latitude: 48.5, longitude: 34.6, feature_code: "PPLA2", country: "Україна" },
            ],
          },
        ],
        ["/forecast?", FORECAST],
      );
      await expect(getWeather("Камʼянське")).resolves.toMatchObject({ city: "Кам'янське" });
    });

    it("falls back to search-language names when translation fails", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      mockFetch(["/search?", PARIS_EN], ["/get?", { error: true }, 500], ["/forecast?", FORECAST]);

      await expect(getWeather("Paris", "uk")).resolves.toMatchObject({
        city: "Paris",
        country: "France",
        temperature: -1.8,
      });
    });

    it("matches names regardless of diacritics", async () => {
      mockFetch(["/search?", PANAMA_PARIS], ["/forecast?", FORECAST]);
      await expect(getWeather("Paris")).resolves.toMatchObject({ city: "París", country: "Panama" });
    });

    it("searches Cyrillic names with language=uk", async () => {
      const fetchMock = mockFetch(["/search?", KYIV_UK], ["/forecast?", FORECAST]);

      await expect(getWeather("Київ")).resolves.toMatchObject({ city: "Київ", country: "Україна" });
      expect(calledUrls(fetchMock)[0]).toContain("language=uk");
    });

    it("translates names when lang differs from the search language", async () => {
      const fetchMock = mockFetch(
        ["/search?", PARIS_EN],
        ["/get?", PARIS_UK_BY_ID],
        ["/forecast?", FORECAST],
      );

      await expect(getWeather("Paris", "uk")).resolves.toMatchObject({
        city: "Париж",
        country: "Франція",
      });
      const getUrl = calledUrls(fetchMock).find((u) => u.includes("/get?"));
      expect(getUrl).toContain("id=2988507");
      expect(getUrl).toContain("language=uk");
    });

    it("does not translate when lang equals the search language", async () => {
      const fetchMock = mockFetch(["/search?", PARIS_EN], ["/forecast?", FORECAST]);

      await getWeather("Paris", "en");
      expect(calledUrls(fetchMock).some((u) => u.includes("/get?"))).toBe(false);
    });

    it("throws UpstreamError on a non-2xx response", async () => {
      mockFetch(["/search?", { error: true, reason: "boom" }, 500]);
      await expect(getWeather("Kyiv")).rejects.toBeInstanceOf(UpstreamError);
    });

    it("throws UpstreamError on a network error or timeout", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        }),
      );
      await expect(getWeather("Kyiv")).rejects.toBeInstanceOf(UpstreamError);
    });

    it("throws UpstreamError on an unexpected forecast body", async () => {
      mockFetch(["/search?", KYIV_EN], ["/forecast?", { current: {} }]);
      await expect(getWeather("Kyiv")).rejects.toBeInstanceOf(UpstreamError);
    });
  });
});
