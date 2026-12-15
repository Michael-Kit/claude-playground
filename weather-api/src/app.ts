import express, { type ErrorRequestHandler } from "express";
import { fileURLToPath } from "node:url";
import { getWeather as defaultGetWeather, UpstreamError, type Lang } from "./openMeteo.js";

export type GetWeather = typeof defaultGetWeather;

// Resolves to weather-api/public from both src/ (tsx) and dist/ (node).
const publicDir = fileURLToPath(new URL("../public", import.meta.url));

const LANGS: readonly string[] = ["uk", "en"] satisfies Lang[];

export function createApp(getWeather: GetWeather = defaultGetWeather) {
  const app = express();

  app.use(express.static(publicDir));

  app.get("/weather", async (req, res) => {
    const { city, lang } = req.query;
    if (typeof city !== "string" || city.trim() === "") {
      res.status(400).json({ error: "Query parameter 'city' is required" });
      return;
    }
    if (lang !== undefined && (typeof lang !== "string" || !LANGS.includes(lang))) {
      res.status(400).json({ error: "Query parameter 'lang' must be 'uk' or 'en'" });
      return;
    }

    const weather = await getWeather(city.trim(), lang as Lang | undefined);
    if (!weather) {
      res.status(404).json({ error: "City not found" });
      return;
    }
    res.json(weather);
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    console.error(error);
    if (error instanceof UpstreamError) {
      res.status(502).json({ error: "Weather service is unavailable" });
      return;
    }
    res.status(500).json({ error: "Internal server error" });
  };
  app.use(handleError);

  return app;
}
