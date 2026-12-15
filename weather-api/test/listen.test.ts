import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { listen, parsePort } from "../src/listen.js";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))),
  );
});

describe("parsePort", () => {
  it("uses 3000 when PORT is not set", () => {
    expect(parsePort(undefined)).toBe(3000);
  });

  it("accepts a valid port", () => {
    expect(parsePort("8080")).toBe(8080);
  });

  it.each(["abc", "", "-1", "65536", "80.5", "3000abc"])("rejects %j", (value) => {
    expect(() => parsePort(value)).toThrow(/PORT/);
  });
});

describe("listen", () => {
  it("resolves with the running server", async () => {
    const server = await listen(createApp(), 0);
    servers.push(server);
    expect(server.listening).toBe(true);
  });

  it("rejects when the port is already in use", async () => {
    const blocker = createServer();
    servers.push(blocker);
    await new Promise<void>((resolve) => blocker.listen(0, resolve));
    const { port } = blocker.address() as AddressInfo;

    await expect(listen(createApp(), port)).rejects.toMatchObject({ code: "EADDRINUSE" });
  });
});
