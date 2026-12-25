import { createRemoteJWKSet, jwtVerify } from "jose";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

const nonceContext = new AsyncLocalStorage<string>();
const nonceCookie = "__Host-paperclip-nextcloud-nonce";
function nonceCookieForState(state: string) {
  return nonceCookie + "-" + createHash("sha256").update(state).digest("hex");
}

export function nextcloudNonceMiddleware(): RequestHandler {
  return (req, res, next) => {
    if (process.env.PAPERCLIP_NEXTCLOUD_SSO_ENABLED !== "true") return next();
    if (req.method === "POST" &&
        (req.path === "/api/auth/sign-in/oauth2" || req.path === "/api/auth/oauth2/link") &&
        req.body?.providerId === "nextcloud") {
      const nonce = randomBytes(32).toString("base64url");
      const json = res.json.bind(res);
      res.json = (body: { url?: string }) => {
        if (typeof body?.url === "string") {
          const url = new URL(body.url);
          const state = url.searchParams.get("state");
          if (!state) return res.status(500).send("Missing OAuth state");
          // Better Auth 1.6 does not apply authorizationUrlParams to the link endpoint.
          url.searchParams.set("nonce", nonce);
          res.cookie(nonceCookieForState(state), nonce, {
            secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 600000,
          });
          body = { ...body, url: url.toString() };
        }
        return json(body);
      };
      return nonceContext.run(nonce, next);
    }
    if (req.method === "GET" && req.path === "/api/auth/oauth2/callback/nextcloud") {
      if (typeof req.query.state !== "string" || !req.query.state) return next();
      const cookieName = nonceCookieForState(req.query.state);
      const nonce = req.headers.cookie?.split(";").map((part) => part.trim())
        .find((part) => part.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
      res.clearCookie(cookieName, { secure: true, httpOnly: true, sameSite: "lax", path: "/" });
      if (nonce && /^[A-Za-z0-9_-]{43}$/.test(nonce)) return nonceContext.run(nonce, next);
    }
    next();
  };
}

function matchesNonce(value: unknown): boolean {
  const expected = nonceContext.getStore();
  return typeof value === "string" && !!expected && value.length === expected.length &&
    timingSafeEqual(Buffer.from(value), Buffer.from(expected));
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
        const nonce = nonceContext.getStore();
        if (!nonce) throw new Error("Missing OIDC nonce");
        return { nonce };
      },
      scopes: ["openid", "profile", "email", "groups"],
      // The verified profile must contain paperclip-access before account creation.
      disableSignUp: false,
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
