import "server-only";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

/**
 * Outbound HTTP for automated checks. URLs come from users, so this guards against SSRF:
 * every hop (including redirects) must resolve only to public addresses, bodies are capped,
 * and each request has a hard deadline. Set RUYAFLOW_CHECKS_ALLOW_PRIVATE=1 only in dev/tests.
 */

export class BlockedAddressError extends Error {
  constructor(host: string) {
    super(`${host} points to a private or internal address`);
    this.name = "BlockedAddressError";
  }
}

const BLOCKED = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  BLOCKED.addSubnet(addr, prefix, "ipv4");
for (const [addr, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  BLOCKED.addSubnet(addr, prefix, "ipv6");

const allowPrivate = () => process.env.RUYAFLOW_CHECKS_ALLOW_PRIVATE === "1";

export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return !BLOCKED.check(ip, "ipv4");
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped?.[1]) return isPublicAddress(mapped[1]);
    return !BLOCKED.check(ip, "ipv6");
  }
  return false;
}

/** DNS lookup that refuses hosts with any non-public address (no partial trust). */
const safeLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true, family: options.family }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = addresses as dns.LookupAddress[];
    if (!allowPrivate() && list.some((a) => !isPublicAddress(a.address)))
      return callback(new BlockedAddressError(hostname), "", 0);
    const first = list[0];
    if (!first) return callback(new Error(`No address for ${hostname}`), "", 0);
    if (options.all)
      return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, first.address, first.family);
  });
};

export type FetchedPage = {
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  bytes: number;
  truncated: boolean;
  elapsedMs: number;
};

export type FetchOptions = {
  method?: "GET" | "HEAD";
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
};

const USER_AGENT = "RuyaFlow-Checks/1.0 (+automated QA evidence)";

export async function fetchPage(rawUrl: string, opts: FetchOptions = {}): Promise<FetchedPage> {
  const { method = "GET", maxBytes = 3 * 1024 * 1024, timeoutMs = 15_000, maxRedirects = 5 } = opts;
  const started = performance.now();
  const deadline = Date.now() + timeoutMs;
  let url = new URL(rawUrl);
  for (let hop = 0; ; hop++) {
    const res = await requestOnce(url, method, maxBytes, deadline);
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= maxRedirects) throw new Error(`More than ${maxRedirects} redirects`);
      url = new URL(location, url);
      continue;
    }
    return { ...res, finalUrl: url.toString(), elapsedMs: Math.round(performance.now() - started) };
  }
}

function requestOnce(url: URL, method: "GET" | "HEAD", maxBytes: number, deadline: number) {
  return new Promise<Omit<FetchedPage, "finalUrl" | "elapsedMs">>((resolve, reject) => {
    if (url.protocol !== "http:" && url.protocol !== "https:")
      return reject(new Error(`Only http(s) links can be checked (${url.protocol})`));
    if (url.username || url.password)
      return reject(new Error("Links with embedded credentials are not fetched"));
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && !allowPrivate() && !isPublicAddress(host))
      return reject(new BlockedAddressError(host));
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new Error("Timed out"));

    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      url,
      {
        method,
        lookup: safeLookup,
        timeout: remaining,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
          "Accept-Encoding": "gzip, deflate, br",
        },
      },
      (res) => {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers))
          if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : v;
        const status = res.statusCode ?? 0;
        if (method === "HEAD" || (status >= 300 && status < 400)) {
          res.resume();
          return resolve({ status, headers, body: "", bytes: 0, truncated: false });
        }
        const enc = headers["content-encoding"]?.toLowerCase();
        const stream =
          enc === "gzip"
            ? res.pipe(zlib.createGunzip())
            : enc === "deflate"
              ? res.pipe(zlib.createInflate())
              : enc === "br"
                ? res.pipe(zlib.createBrotliDecompress())
                : res;
        const chunks: Buffer[] = [];
        let bytes = 0;
        let truncated = false;
        const finish = () =>
          resolve({
            status,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
            bytes,
            truncated,
          });
        stream.on("data", (c: Buffer) => {
          if (truncated) return;
          bytes += c.length;
          if (bytes > maxBytes) {
            truncated = true;
            chunks.push(c.subarray(0, c.length - (bytes - maxBytes)));
            bytes = maxBytes;
            req.destroy();
            finish();
            return;
          }
          chunks.push(c);
        });
        stream.on("end", finish);
        stream.on("error", (e) => (truncated ? undefined : reject(e)));
      },
    );
    // `timeout` above is per-socket idle time; this caps the whole request, slow drips included.
    const timer = setTimeout(() => req.destroy(new Error("Timed out")), remaining);
    req.on("close", () => clearTimeout(timer));
    req.on("timeout", () => req.destroy(new Error("Timed out")));
    req.on("error", reject);
    req.end();
  });
}

/** Short, user-facing reason for a failed request. */
export function describeFetchError(e: unknown): string {
  if (e instanceof BlockedAddressError) return e.message;
  const code = (e as { code?: string })?.code;
  if (code === "ENOTFOUND") return "Domain not found";
  if (code === "ECONNREFUSED") return "Connection refused";
  if (code === "ECONNRESET") return "Connection reset";
  if (code?.startsWith("ERR_TLS") || code?.includes("CERT"))
    return `TLS/certificate error (${code})`;
  return e instanceof Error ? (e.message.split("\n")[0] ?? "Request failed") : "Request failed";
}
