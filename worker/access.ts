export type OwnerAccessEnvironment = {
  ALLOW_LOCAL_DEV?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  OWNER_EMAIL?: string;
};

type AccessKey = JsonWebKey & { kid?: string; alg?: string; use?: string };
type AccessClaims = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  email?: string;
};

type AccessResult =
  | { ok: true; mode: "local" | "cloudflare-access" }
  | { ok: false; status: 401 | 503; code: string; message: string };

let keyCache: { domain: string; expiresAt: number; keys: AccessKey[] } | null = null;

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function decodeJsonPart<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;
}

async function fetchAccessKeys(domain: string, force = false): Promise<AccessKey[]> {
  if (!force && keyCache && keyCache.domain === domain && keyCache.expiresAt > Date.now()) {
    return keyCache.keys;
  }

  const endpoint = `https://${domain}/cdn-cgi/access/certs`;
  const response = await fetch(endpoint, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Cloudflare Access key request failed: ${response.status}`);

  const body = (await response.json()) as { keys?: AccessKey[] };
  if (!Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error("Cloudflare Access did not return a signing key set.");
  }

  keyCache = { domain, keys: body.keys, expiresAt: Date.now() + 10 * 60 * 1000 };
  return body.keys;
}

async function verifyAccessToken(
  token: string,
  domain: string,
  audience: string,
  ownerEmail: string,
): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const header = decodeJsonPart<{ alg?: string; kid?: string }>(parts[0]);
  if (header.alg !== "RS256" || !header.kid) return false;

  let keys = await fetchAccessKeys(domain);
  let jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) {
    keys = await fetchAccessKeys(domain, true);
    jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
  }
  if (!jwk) return false;

  const publicKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );

  const validSignature = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    publicKey,
    toArrayBuffer(decodeBase64Url(parts[2])),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!validSignature) return false;

  const claims = decodeJsonPart<AccessClaims>(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];

  return (
    claims.iss === `https://${domain}` &&
    audiences.includes(audience) &&
    typeof claims.exp === "number" &&
    claims.exp > now &&
    (typeof claims.nbf !== "number" || claims.nbf <= now) &&
    typeof claims.email === "string" &&
    claims.email.toLowerCase() === ownerEmail.toLowerCase()
  );
}

export async function requireOwnerAccess(
  request: Request,
  environment: OwnerAccessEnvironment,
): Promise<AccessResult> {
  const hostname = new URL(request.url).hostname.toLowerCase();
  const isLoopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";

  if (isLoopback && environment.ALLOW_LOCAL_DEV === "true") {
    return { ok: true, mode: "local" };
  }

  const domain = environment.CF_ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  const audience = environment.CF_ACCESS_AUD?.trim();
  const ownerEmail = environment.OWNER_EMAIL?.trim();

  if (!domain || !/^[a-z0-9.-]+$/i.test(domain) || !audience || !ownerEmail) {
    return {
      ok: false,
      status: 503,
      code: "ACCESS_NOT_CONFIGURED",
      message: "Single-owner Cloudflare Access protection is not configured.",
    };
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: "OWNER_ACCESS_REQUIRED",
      message: "Authenticate through the configured Cloudflare Access application.",
    };
  }

  try {
    const valid = await verifyAccessToken(token, domain, audience, ownerEmail);
    return valid
      ? { ok: true, mode: "cloudflare-access" }
      : {
          ok: false,
          status: 401,
          code: "OWNER_ACCESS_INVALID",
          message: "The Cloudflare Access identity is not authorized for this workspace.",
        };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "ACCESS_VALIDATION_UNAVAILABLE",
      message: "The owner's access token could not be validated. Try again shortly.",
    };
  }
}
