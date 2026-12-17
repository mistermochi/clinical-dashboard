/**
 * Optional Cloudflare Access gate for /api/*.
 *
 * When ACCESS_TEAM_DOMAIN and ACCESS_AUD are set (wrangler.toml [vars]
 * or secrets), every API request must carry a valid
 * `Cf-Access-Jwt-Assertion` header — the JWT Cloudflare Access injects
 * after the user passes the Access login. The signature is verified
 * against the team's published JWKS; audience and expiry are checked.
 *
 * When the vars are unset the API is open to anyone who knows the URL.
 * That is fine for local `wrangler dev`, but enable Access before
 * relying on the deployed URL — see README "Lock it down".
 */

export interface AccessEnv {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}

interface Jwk {
  kid: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
}

let jwksCache: { domain: string; keys: Jwk[]; fetchedAt: number } | null =
  null;

async function fetchJwks(domain: string): Promise<Jwk[]> {
  const now = Date.now();
  if (
    jwksCache &&
    jwksCache.domain === domain &&
    now - jwksCache.fetchedAt < 60 * 60 * 1000
  ) {
    return jwksCache.keys;
  }
  const res = await fetch(
    `https://${domain}/cdn-cgi/access/certs`,
  );
  if (!res.ok) throw new Error(`Access certs fetch failed: ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = body.keys ?? [];
  jwksCache = { domain, keys, fetchedAt: now };
  return keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** True when Access is not configured, or the request carries a valid JWT. */
export async function accessAllowed(
  request: Request,
  env: AccessEnv,
): Promise<boolean> {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim();
  const aud = env.ACCESS_AUD?.trim();
  if (!domain || !aud) return true; // not configured — see README

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [headerB64, payloadB64, signatureB64] = parts as [
    string,
    string,
    string,
  ];

  let header: { kid?: string; alg?: string };
  let payload: { aud?: string | string[]; exp?: number; iss?: string };
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(payloadB64)));
  } catch {
    return false;
  }
  if (header.alg !== "RS256" || !header.kid) return false;
  if (payload.iss !== `https://${domain}`) return false;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return false;
  if (!payload.exp || payload.exp * 1000 < Date.now()) return false;

  const keys = await fetchJwks(domain);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return false;
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk as JsonWebKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlToBytes(signatureB64) as BufferSource,
    new TextEncoder().encode(`${headerB64}.${payloadB64}`) as BufferSource,
  );
}
