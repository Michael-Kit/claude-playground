/**
 * Tests public/app.js against a minimal fake DOM (no browser, no jsdom).
 * getWeather from public/weather.js is replaced, and each test controls when
 * every call resolves, to reproduce the order of events that caused stale results.
 */
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// PAGE_SCRIPT lets a run point at another copy of app.js, e.g. an old version.
const SCRIPT = pathToFileURL(process.env.PAGE_SCRIPT ?? "public/app.js").href;

type Listener = (event: { preventDefault(): void }) => void;

class FakeElement {
  textContent = "";
  hidden = false;
  disabled = false;
  value = "";
  placeholder = "";
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  listeners: Record<string, Listener[]> = {};
  submitButton?: FakeElement;

  addEventListener(type: string, listener: Listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  querySelector() {
    return this.submitButton;
  }
  fire(type: string) {
    for (const listener of this.listeners[type] ?? []) listener({ preventDefault() {} });
  }
}

interface PendingCall {
  city: string;
  lang: string;
  /** Resolves getWeather() with a result (null: city not found). */
  resolve(result: unknown): Promise<void>;
  /** Rejects getWeather() with an error. */
  reject(error: unknown): Promise<void>;
}

let ids: Record<string, FakeElement>;
let langButtons: FakeElement[];
let calls: PendingCall[];
let sky: string | undefined;
let UpstreamError: new (message: string) => Error;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  ids = Object.fromEntries(
    ["search", "city", "temperature", "place", "observed", "message"].map((id) => [
      id,
      new FakeElement(),
    ]),
  );
  ids.search!.submitButton = new FakeElement();
  langButtons = ["uk", "en"].map((lang) => {
    const button = new FakeElement();
    button.dataset.lang = lang;
    return button;
  });
  calls = [];
  sky = undefined;
  const storage = new Map<string, string>();

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal("document", {
    title: "",
    documentElement: {
      lang: "uk",
      style: { setProperty: (_name: string, value: string) => (sky = value) },
    },
    getElementById: (id: string) => ids[id],
    querySelectorAll: (selector: string) => (selector === "[data-lang]" ? langButtons : []),
  });

  vi.resetModules();
  vi.doMock("../public/weather.js", async (importOriginal) => {
    const original = await importOriginal<{ UpstreamError: typeof UpstreamError }>();
    UpstreamError = original.UpstreamError;
    return {
      ...original,
      getWeather: vi.fn(
        (city: string, lang: string) =>
          new Promise((resolve, reject) => {
            calls.push({
              city,
              lang,
              async resolve(result) {
                resolve(result);
                await flush();
              },
              async reject(error) {
                reject(error);
                await flush();
              },
            });
          }),
      ),
    };
  });
  await import(SCRIPT);
});

afterEach(() => {
  vi.doUnmock("../public/weather.js");
  vi.unstubAllGlobals();
});

function search(city: string) {
  ids.city!.value = city;
  ids.search!.fire("submit");
}

const clickLang = (lang: "uk" | "en") => langButtons.find((b) => b.dataset.lang === lang)!.fire("click");

const weather = (city: string, country: string, temperature: number) => ({
  city,
  country,
  temperature,
  unit: "C",
  observedAt: "2026-12-15T13:15:00.000Z",
});

describe("page script", () => {
  it("shows the weather of a search", async () => {
    search("Kyiv");
    await calls[0]!.resolve(weather("Київ", "Україна", -2.3));

    expect(ids.place!.textContent).toBe("Київ, Україна");
    expect(ids.place!.hidden).toBe(false);
    expect(calls[0]!.city).toBe("Kyiv");
    expect(calls[0]!.lang).toBe("uk");
  });

  it("does not let an older response overwrite a newer one", async () => {
    search("Kyiv");
    search("Paris");

    // The newer request finishes first; the older one arrives later.
    await calls[1]!.resolve(weather("Париж", "Франція", 12.6));
    await calls[0]!.resolve(weather("Київ", "Україна", -2.3));

    expect(ids.place!.textContent).toBe("Париж, Франція");
    expect(ids.search!.submitButton!.disabled).toBe(false);
    // Background colour for 12.6 °C, between the 0 °C and 15 °C stops.
    expect(sky).toBe("rgb(32,181,179)");
  });

  it("refetches in the new language when switched while the first search loads", async () => {
    search("Kyiv");
    clickLang("en");

    expect(calls).toHaveLength(2);
    expect(calls[1]!.lang).toBe("en");

    await calls[1]!.resolve(weather("Kyiv", "Ukraine", -2.3));
    await calls[0]!.resolve(weather("Київ", "Україна", -2.3));

    expect(ids.place!.textContent).toBe("Kyiv, Ukraine");
  });

  it("refetches in the new language when switched after a result", async () => {
    search("Kyiv");
    await calls[0]!.resolve(weather("Київ", "Україна", -2.3));
    clickLang("en");
    await calls[1]!.resolve(weather("Kyiv", "Ukraine", -2.3));

    expect(ids.place!.textContent).toBe("Kyiv, Ukraine");
  });

  it("shows a localized message for an unknown city", async () => {
    search("Kyev");
    await calls[0]!.resolve(null);

    expect(ids.message!.textContent).toBe("Місто не знайдено.");
    expect(ids.message!.hidden).toBe(false);
    expect(ids.place!.hidden).toBe(true);
  });

  it("shows a localized message when the weather service fails", async () => {
    search("Kyiv");
    await calls[0]!.reject(new UpstreamError("boom"));

    expect(ids.message!.textContent).toBe("Сервіс погоди зараз недоступний. Спробуйте пізніше.");
  });

  it("shows a generic message on any other error", async () => {
    search("Kyiv");
    await calls[0]!.reject(new TypeError("bug"));

    expect(ids.message!.textContent).toBe("Не вдалося отримати погоду. Спробуйте ще раз.");
  });
});
