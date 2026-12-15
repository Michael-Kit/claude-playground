import { createApp } from "./app.js";
import { listen, parsePort } from "./listen.js";

try {
  const port = parsePort(process.env.PORT);
  await listen(createApp(), port);
  console.log(`Weather API listening on http://localhost:${port}`);
} catch (error) {
  console.error("Weather API failed to start:", error);
  process.exitCode = 1;
}
