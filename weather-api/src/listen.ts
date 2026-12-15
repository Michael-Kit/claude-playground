import type { Server } from "node:http";
import type { Express } from "express";

/** Reads PORT; 3000 when unset. Throws on anything that is not a valid port. */
export function parsePort(value: string | undefined): number {
  if (value === undefined) {
    return 3000;
  }
  if (!/^\d+$/.test(value) || Number(value) > 65535) {
    throw new Error(`PORT must be a whole number from 0 to 65535, got "${value}"`);
  }
  return Number(value);
}

/**
 * Starts the server. Resolves once it is listening and rejects if it cannot
 * start (for example EADDRINUSE). Express 5's app.listen calls its callback
 * for both cases, so a plain callback would report a failed start as success.
 */
export function listen(app: Express, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, (error?: Error) => {
      if (error) {
        reject(error);
      } else {
        resolve(server);
      }
    });
  });
}
