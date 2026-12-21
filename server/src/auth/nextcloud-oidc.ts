import { createRemoteJWKSet, jwtVerify } from "jose";
import { genericOAuth } from "better-auth/plugins/generic-oauth";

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
  let metadata: Promise<{ issuer: string; jwks_uri: string }> | undefined;
  let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
  return genericOAuth({
    config: [{
      providerId: "nextcloud",
      clientId,
      clientSecret,
      issuer,
      discoveryUrl: discovery,
      pkce: true,
      scopes: ["openid", "profile", "email", "groups"],
      disableSignUp: true,
      getUserInfo: async (tokens) => {
        if (!tokens.idToken) return null;
        try {
          metadata ??= fetch(discovery, { redirect: "error", signal: AbortSignal.timeout(10000) })
            .then(async (res) => {
              if (!res.ok) throw new Error("OIDC discovery failed");
              const doc = await res.json() as { issuer: string; jwks_uri: string };
              if (doc.issuer !== issuer || !doc.jwks_uri?.startsWith("https://")) throw new Error("Invalid OIDC metadata");
              return doc;
            }).catch((error) => { metadata = undefined; throw error; });
          const doc = await metadata;
          jwks ??= createRemoteJWKSet(new URL(doc.jwks_uri));
          const { payload } = await jwtVerify(tokens.idToken, jwks, {
            issuer, audience: clientId, algorithms: ["RS256"], requiredClaims: ["sub", "exp", "iat"],
          });
          if (typeof payload.sub !== "string" || !payload.sub ||
              typeof payload.email !== "string" || !payload.email ||
              !Array.isArray(payload.groups) || !payload.groups.includes("paperclip-access")) return null;
          return {
            id: payload.sub, email: payload.email, emailVerified: false,
            name: typeof payload.name === "string" ? payload.name : payload.sub,
          };
        } catch {
          return null;
        }
      },
    }],
  });
}
