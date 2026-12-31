import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_REDIRECTS, MAX_RESPONSE_BYTES } from "../../src/limits.js";
import { NetFetch, ResolverError, readCapped } from "../../src/resolver/adapter.js";
import { Cache } from "../../src/resolver/cache.js";
import { Substance } from "../../src/resolver/substance.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolver response cap", () => {
  it("accepts a body at exactly the limit", async () => {
    const body = await readCapped(new Response("x".repeat(MAX_RESPONSE_BYTES)));
    expect(body.length).toBe(MAX_RESPONSE_BYTES);
  });

  it("rejects a streamed body one byte over the limit", async () => {
    await expect(readCapped(new Response("x".repeat(MAX_RESPONSE_BYTES + 1)))).rejects.toThrow(
      ResolverError,
    );
    await expect(readCapped(new Response("x".repeat(MAX_RESPONSE_BYTES + 1)))).rejects.toThrow(
      /exceeds the 1048576-byte limit/,
    );
  });

  it("rejects an oversized Content-Length before reading the body", async () => {
    const response = new Response("", {
      headers: { "content-length": String(MAX_RESPONSE_BYTES + 1) },
    });
    await expect(readCapped(response)).rejects.toThrow(/exceeds the 1048576-byte limit/);
  });
});

describe("NetFetch posture", () => {
  it("rejects non-https URLs before any request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(new NetFetch().get("http://example.com/x", {})).rejects.toThrow(
      /must be https/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("follows redirects up to the cap and returns the final body", async () => {
    const responses = [
      new Response(null, { status: 302, headers: { location: "/one" } }),
      new Response(null, { status: 302, headers: { location: "/two" } }),
      new Response("ok"),
    ];
    const fetchSpy = vi.fn(async () => responses.shift() as Response);
    vi.stubGlobal("fetch", fetchSpy);
    await expect(new NetFetch().get("https://example.com/start", {})).resolves.toBe("ok");
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("rejects more redirects than the cap", async () => {
    const fetchSpy = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "/loop" } }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    await expect(new NetFetch().get("https://example.com/start", {})).rejects.toThrow(
      /too many redirects/,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_REDIRECTS + 1);
  });

  it("rejects a redirect to a non-https location", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://x.test/" } })),
    );
    await expect(new NetFetch().get("https://example.com/start", {})).rejects.toThrow(
      /must be https/,
    );
  });
});

describe("resolver cache ceiling", () => {
  const dir = mkdtempSync(join(tmpdir(), "asciichem-cache-caps-"));
  const cache = new Cache({ base: dir, subPath: "resolver" });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes and reads an entry within the ceiling", async () => {
    const key = cache.keyFor("pubchem", "name", "water");
    const substance = new Substance("water");
    await cache.write(key, substance);
    const read = await cache.read(key);
    expect(read?.preferredName).toBe("water");
  });

  it("treats an oversized cache file as a miss", async () => {
    const key = cache.keyFor("pubchem", "name", "water");
    mkdirSync(cache.dir, { recursive: true });
    writeFileSync(join(cache.dir, `${key}.json`), " ".repeat(MAX_RESPONSE_BYTES + 1));
    expect(await cache.read(key)).toBeNull();
  });

  it("skips writing an entry that exceeds the ceiling", async () => {
    const key = cache.keyFor("pubchem", "name", "huge");
    const huge = new Substance("x".repeat(MAX_RESPONSE_BYTES + 1));
    await cache.write(key, huge);
    expect(existsSync(join(cache.dir, `${key}.json`))).toBe(false);
  });

  it("leaves an in-ceiling entry file on disk", async () => {
    const key = cache.keyFor("pubchem", "name", "water");
    await cache.write(key, new Substance("water"));
    expect(statSync(join(cache.dir, `${key}.json`)).size).toBeLessThanOrEqual(MAX_RESPONSE_BYTES);
    expect(readFileSync(join(cache.dir, `${key}.json`), "utf8")).toContain("water");
  });
});
