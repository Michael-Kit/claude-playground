import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type GetWeather } from "../src/app.js";
import { UpstreamError, type Weather } from "../src/openMeteo.js";

const KYIV: Weather = {
  city: "Kyiv",
  country: "Ukraine",
  temperature: -1.8,
  unit: "C",
  observedAt: "2026-12-15T13:15:00.000Z",
};

afterEach(() => {
  vi.restoreAllMocks();
});

function appWith(impl: GetWeather) {
  const getWeather = vi.fn(impl);
  return { app: createApp(getWeather), getWeather };
}

describe("GET /weather", () => {
  it("returns the weather as JSON", async () => {
    const { app, getWeather } = appWith(async () => KYIV);

    const res = await request(app).get("/weather").query({ city: " Kyiv " });

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.body).toEqual(KYIV);
    expect(getWeather).toHaveBeenCalledWith("Kyiv", undefined);
  });

  it("passes lang through", async () => {
    const { app, getWeather } = appWith(async () => KYIV);

    await request(app).get("/weather").query({ city: "Paris", lang: "uk" });

    expect(getWeather).toHaveBeenCalledWith("Paris", "uk");
  });

  it("returns 404 for an unknown city", async () => {
    const { app } = appWith(async () => null);

    const res = await request(app).get("/weather").query({ city: "Qwxzzzyville" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "City not found" });
  });

  it.each([
    ["no city", ""],
    ["an empty city", "?city=%20%20"],
    ["a repeated city", "?city=Kyiv&city=Lviv"],
    ["an unsupported lang", "?city=Kyiv&lang=fr"],
  ])("returns 400 for %s", async (_name, query) => {
    const { app, getWeather } = appWith(async () => KYIV);

    const res = await request(app).get(`/weather${query}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(expect.any(String));
    expect(getWeather).not.toHaveBeenCalled();
  });

  it("returns 502 when the weather service fails", async () => {
    const { app } = appWith(async () => {
      throw new UpstreamError("timeout");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app).get("/weather").query({ city: "Kyiv" });

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: "Weather service is unavailable" });
  });

  it("returns 500 for other errors", async () => {
    const { app } = appWith(async () => {
      throw new Error("bug");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app).get("/weather").query({ city: "Kyiv" });

    expect(res.status).toBe(500);
  });
});

describe("other routes", () => {
  it("serves the page at /", async () => {
    const res = await request(createApp()).get("/");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain('id="search"');
  });

  it("returns JSON 404 for unknown routes", async () => {
    const res = await request(createApp()).get("/nope");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
  });
});
