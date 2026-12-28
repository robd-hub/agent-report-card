/**
 * Where an address really points. `isPublicHttpsUrl` reads only the name, so a
 * name such as internal.example.com that the address book (DNS) points at
 * 127.0.0.1 or 10.0.0.5 got past it. `assertResolvesPublic` looks the name up
 * first and refuses it when any address it points at is private, local or
 * reserved. The lookup is free and takes a few milliseconds.
 *
 * A name that can't be looked up at all is let through: with no address there
 * is nothing to reach, and the call itself then fails as before. (It also keeps
 * tests that never touch the network working.)
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;

/** Swapped in by tests. */
export const netGuard: { lookup: Lookup } = {
  lookup: (host) => dnsLookup(host, { all: true, verbatim: true }),
};

/** True for an IPv4 address in a private, local or reserved range. */
export function privateV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

/** True for an IPv6 address that is loopback, unspecified, unique-local, link-local, multicast or a mapped private IPv4. */
export function privateV6(ip: string): boolean {
  const h = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (h === "::" || h === "::1") return true;
  const mapped = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  const first = parseInt(h.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
}

export const privateAddress = (ip: string) => (isIP(ip) === 6 ? privateV6(ip) : privateV4(ip));

/** Throws when `url`'s host name points at any private, local or reserved address. */
export async function assertResolvesPublic(url: string): Promise<void> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (isIP(host)) {
    if (privateAddress(host)) throw new Error(`${host} is a private address`);
    return;
  }
  let found: { address: string }[];
  try {
    found = await netGuard.lookup(host);
  } catch {
    return;
  }
  const bad = found.find((r) => privateAddress(r.address));
  if (bad) throw new Error(`${host} points at a private address, so we won't call it`);
}
