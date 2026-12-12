// The address a request came from, for the per-IP rate limits (02-01, section 7). X-Forwarded-For is believed only
// from TRUSTED_PROXIES: anyone can send the header, so trusting it blindly would let a client pick its own bucket.
import { BlockList, isIP } from "node:net";

/** "::ffff:192.0.2.1" is IPv4 as an IPv6 socket reports it. */
function plainAddress(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  return mapped?.[1] ?? address;
}

export function trustedProxyList(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [address = "", prefix] = entry.split("/");
    const type = isIP(address) === 4 ? "ipv4" : "ipv6";
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return list;
}

function isTrusted(list: BlockList, address: string): boolean {
  const family = isIP(address);
  return family !== 0 && list.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * The client's address: the socket's peer, or, when the peer is a trusted proxy, the rightmost X-Forwarded-For entry
 * that is not one (proxies append to the right, so entries left of an untrusted one may be forged). Null when the
 * request did not come through a socket (tests).
 */
export function clientAddress(peer: string | null, forwardedFor: string | null, trusted: BlockList): string | null {
  if (peer === null) return null;
  let address = plainAddress(peer);
  if (forwardedFor === null || !isTrusted(trusted, address)) return address;
  const hops = forwardedFor
    .split(",")
    .map((hop) => plainAddress(hop.trim()))
    .filter((hop) => hop !== "");
  for (const hop of hops.reverse()) {
    if (isIP(hop) === 0) break;
    address = hop;
    if (!isTrusted(trusted, hop)) break;
  }
  return address;
}

/** Expands "2001:db8::1" to its eight groups of four hex digits. */
function ipv6Groups(address: string): string[] {
  const [head = "", tail] = address.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const zeros = Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((group) => group.padStart(4, "0").toLowerCase());
}

/**
 * The rate-limit bucket of an address. An IPv6 user usually holds a whole /64, so the bucket is the /64, as Better
 * Auth does for the sign-in limit; IPv6 with an embedded IPv4 tail is rare enough to keep whole.
 */
export function rateLimitKeyOf(address: string | null): string {
  if (address === null) return "unknown";
  if (isIP(address) !== 6 || address.includes(".")) return address;
  return `${ipv6Groups(address).slice(0, 4).join(":")}::/64`;
}
