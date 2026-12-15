/**
 * Tests public/app.js against a minimal fake DOM (no browser, no jsdom).
 * Each test controls when every fetch response and its JSON body resolve,
 * to reproduce the order of events that caused stale results.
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

interface PendingFetch {
  url: string;
  /** Resolves fetch() with the status; the JSON body stays pending. */
  sendHeaders(status: number): Promise<void>;
  /** Resolves the JSON body. */
  sendBody(body: unknown): Promise<void>;
  /** Both, one after the other. */
  respond(status: number, body: unknown): Promise<void>;
}

let ids: Record<string, FakeElement>;
let langButtons: FakeElement[];
let fetches: PendingFetch[];
let sky: string | undefined;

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
  fetches = [];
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
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      const response = deferred<unknown>();
      const json = deferred<unknown>();
      const pending: PendingFetch = {
        url,
        async sendHeaders(status) {
          response.resolve({ ok: status < 400, status, json: () => json.promise });
          await flush();
        },
        async sendBody(body) {
          json.resolve(body);
          await flush();
        },
        async respond(status, body) {
          await pending.sendHeaders(status);
          await pending.sendBody(body);
        },
      };
      fetches.push(pending);
      return response.promise;
    }),
  );

  vi.resetModules();
  await import(SCRIPT);
});

afterEach(() => {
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
    await fetches[0]!.respond(200, weather("Київ", "Україна", -2.3));

    expect(ids.place!.textContent).toBe("Київ, Україна");
    expect(ids.place!.hidden).toBe(false);
    expect(fetches[0]!.url).toContain("lang=uk");
  });

  it("does not let an older response overwrite a newer one", async () => {
    search("Kyiv");
    search("Paris");

    // The newer request finishes first; the older one arrives later.
    await fetches[1]!.respond(200, weather("Париж", "Франція", 12.6));
    await fetches[0]!.respond(200, weather("Київ", "Україна", -2.3));

    expect(ids.place!.textContent).toBe("Париж, Франція");
    expect(ids.search!.submitButton!.disabled).toBe(false);
  });

  it("does not let an older body that resolves late overwrite a newer result", async () => {
    search("Kyiv");
    // The first response's headers arrive, its body is still downloading...
    await fetches[0]!.sendHeaders(200);
    // ...when a newer search starts and finishes.
    search("Paris");
    await fetches[1]!.respond(200, weather("Париж", "Франція", 12.6));
    await fetches[0]!.sendBody(weather("Київ", "Україна", -2.3));

    expect(ids.place!.textContent).toBe("Париж, Франція");
    // Background colour for 12.6 °C, between the 0 °C and 15 °C stops.
    expect(sky).toBe("rgb(32,181,179)");
  });

  it("refetches in the new language when switched while the first search loads", async () => {
    search("Kyiv");
    clickLang("en");

    expect(fetches).toHaveLength(2);
    expect(fetches[1]!.url).toContain("lang=en");

    await fetches[1]!.respond(200, weather("Kyiv", "Ukraine", -2.3));
    await fetches[0]!.respond(200, weather("Київ", "Україна", -2.3));

    expect(ids.place!.textContent).toBe("Kyiv, Ukraine");
  });

  it("refetches in the new language when switched after a result", async () => {
    search("Kyiv");
    await fetches[0]!.respond(200, weather("Київ", "Україна", -2.3));
    clickLang("en");
    await fetches[1]!.respond(200, weather("Kyiv", "Ukraine", -2.3));

    expect(ids.place!.textContent).toBe("Kyiv, Ukraine");
  });

  it("shows a localized message for an unknown city", async () => {
    search("Kyev");
    await fetches[0]!.respond(404, { error: "City not found" });

    expect(ids.message!.textContent).toBe("Місто не знайдено.");
    expect(ids.message!.hidden).toBe(false);
    expect(ids.place!.hidden).toBe(true);
  });
});
