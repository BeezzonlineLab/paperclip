import { createRemoteJWKSet, jwtVerify } from "jose";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

const nonceContext = new AsyncLocalStorage<{ nonce?: string; candidates?: string[]; consume?: (nonce: string) => void }>();
const nonceCookie = "__Host-paperclip-nextcloud-nonce";
const cookieFor = (nonce: string) => `${nonceCookie}-${createHash("sha256").update(nonce).digest("hex")}`;

export function nextcloudNonceMiddleware(): RequestHandler {
  return (req, res, next) => {
    if (process.env.PAPERCLIP_NEXTCLOUD_SSO_ENABLED !== "true") return next();
    if (req.method === "POST" &&
        (req.path === "/api/auth/sign-in/oauth2" || req.path === "/api/auth/oauth2/link") &&
        req.body?.providerId === "nextcloud") {
      const nonce = randomBytes(32).toString("base64url");
      res.cookie(cookieFor(nonce), nonce, {
        secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 600000,
      });
      return nonceContext.run({ nonce }, next);
    }
    if (req.method === "GET" && req.path === "/api/auth/oauth2/callback/nextcloud") {
      if (typeof req.query.state !== "string" || !req.query.state) return next();
      const candidates = (req.headers.cookie ?? "").split(";").slice(0, 100).flatMap((part) => {
        const [name, value] = part.trim().split("=");
        return value && /^[A-Za-z0-9_-]{43}$/.test(value) && name === cookieFor(value) ? [value] : [];
      });
      return nonceContext.run({ candidates, consume: (nonce) => {
        res.clearCookie(cookieFor(nonce), { secure: true, httpOnly: true, sameSite: "lax", path: "/" });
      } }, next);
    }
    next();
  };
}

function matchesNonce(value: unknown): boolean {
  const context = nonceContext.getStore();
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  const matched = context?.candidates?.some((expected) => timingSafeEqual(Buffer.from(value), Buffer.from(expected)));
  if (matched) context?.consume?.(value);
  return !!matched;
}

export function nextcloudProfile(
  subject: unknown,
  profile: Record<string, unknown>,
) {
  if (typeof subject !== "string" || !subject || profile.sub !== subject ||
      typeof profile.email !== "string" || !profile.email ||
      !Array.isArray(profile.groups) || !profile.groups.includes("paperclip-access")) return null;
  return {
    id: subject, email: profile.email, emailVerified: false,
    name: typeof profile.name === "string" ? profile.name : subject,
  };
}

export function nextcloudOidcConfig(env: NodeJS.ProcessEnv = process.env): ReturnType<typeof genericOAuth> | null {
  if (env.PAPERCLIP_NEXTCLOUD_SSO_ENABLED !== "true") return null;
  const issuer = env.PAPERCLIP_NEXTCLOUD_OIDC_ISSUER?.replace(/\/$/, "");
  const clientId = env.PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_ID;
  const clientSecret = env.PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_SECRET;
  if (!issuer || !clientId || !clientSecret || !issuer.startsWith("https://")) {
    throw new Error("Nextcloud SSO requires an HTTPS issuer and client credentials");
  }
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
  // Nextcloud's discovery URL may differ from its issuer URL.
  const discovery = env.PAPERCLIP_NEXTCLOUD_OIDC_DISCOVERY_URL || discoveryUrl;
  if (!discovery.startsWith("https://")) throw new Error("OIDC discovery must use HTTPS");
  let metadata: Promise<{ issuer: string; jwks_uri: string; userinfo_endpoint?: string }> | undefined;
  let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
  return genericOAuth({
    config: [{
      providerId: "nextcloud",
      clientId,
      clientSecret,
      issuer,
      discoveryUrl: discovery,
      pkce: true,
      authorizationUrlParams: () => {
        const nonce = nonceContext.getStore()?.nonce;
        if (!nonce) throw new Error("Missing OIDC nonce");
        return { nonce };
      },
      scopes: ["openid", "profile", "email", "groups"],
      disableSignUp: true,
      getUserInfo: async (tokens) => {
        if (!tokens.idToken) return null;
        try {
          metadata ??= fetch(discovery, { redirect: "error", signal: AbortSignal.timeout(10000) })
            .then(async (res) => {
              if (!res.ok) throw new Error("OIDC discovery failed");
              const doc = await res.json() as { issuer: string; jwks_uri: string; userinfo_endpoint?: string };
              if (doc.issuer !== issuer || !doc.jwks_uri?.startsWith("https://")) throw new Error("Invalid OIDC metadata");
              return doc;
            }).catch((error) => { metadata = undefined; throw error; });
          const doc = await metadata;
          jwks ??= createRemoteJWKSet(new URL(doc.jwks_uri));
          const { payload } = await jwtVerify(tokens.idToken, jwks, {
            issuer, audience: clientId, algorithms: ["RS256"], requiredClaims: ["sub", "exp", "iat"],
          });
          if (!matchesNonce(payload.nonce)) return null;
          if (typeof payload.sub !== "string" || !payload.sub) return null;
          let profile: Record<string, unknown> = payload;
          if (typeof payload.email !== "string" || !Array.isArray(payload.groups)) {
            if (!tokens.accessToken || !doc.userinfo_endpoint?.startsWith("https://")) return null;
            const response = await fetch(doc.userinfo_endpoint, {
              headers: { Authorization: `Bearer ${tokens.accessToken}` },
              redirect: "error", signal: AbortSignal.timeout(10000),
            });
            if (!response.ok) return null;
            profile = await response.json() as Record<string, unknown>;
            if (profile.sub !== payload.sub) return null;
          }
          return nextcloudProfile(payload.sub, profile);
        } catch {
          return null;
        }
      },
    }],
  });
}
