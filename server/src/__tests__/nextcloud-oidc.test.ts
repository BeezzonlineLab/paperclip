import { afterEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { nextcloudOidcConfig, nextcloudProfile, nextcloudNonceMiddleware } from "../auth/nextcloud-oidc.js";
import type { Request, Response } from "express";

async function withNonce<T>(run: (nonce: string) => Promise<T>): Promise<T> {
  vi.stubEnv("PAPERCLIP_NEXTCLOUD_SSO_ENABLED", "true");
  let nonce = "";
  let cookieName = "";
  const response = {
    cookie: (name: string, value: string) => { cookieName = name; nonce = value; },
    json: () => {},
  };
  const middleware = nextcloudNonceMiddleware();
  middleware(
    { method: "POST", path: "/api/auth/sign-in/oauth2", body: { providerId: "nextcloud" } } as Request,
    response as unknown as Response,
    () => { response.json({ url: "https://example.test/authorize?state=test-state" }); },
  );
  return new Promise<T>((resolve, reject) => {
    middleware(
      { method: "GET", path: "/api/auth/oauth2/callback/nextcloud",
        query: { state: "test-state" }, headers: { cookie: `${cookieName}=${nonce}` } } as unknown as Request,
      { clearCookie: () => {} } as unknown as Response,
      () => { void run(nonce).then(resolve, reject); },
    );
  });
}

describe("Nextcloud OIDC configuration", () => {
  it("permits identity creation for the gated Nextcloud provider", () => {
    const plugin = nextcloudOidcConfig({
      PAPERCLIP_NEXTCLOUD_SSO_ENABLED: "true",
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: "https://example.test",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_ID: "client",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_SECRET: "secret",
    })!;
    expect(plugin.options.config[0]).toMatchObject({ providerId: "nextcloud", disableSignUp: false, pkce: true });
    expect(nextcloudProfile("user", { sub: "user", email: "user@example.test", groups: [] })).toBeNull();
  });

  it("is disabled by default", () => {
    expect(nextcloudOidcConfig({})).toBeNull();
  });

  it("fails closed when enabled without credentials or HTTPS", () => {
    expect(() => nextcloudOidcConfig({ PAPERCLIP_NEXTCLOUD_SSO_ENABLED: "true" })).toThrow();
    expect(() => nextcloudOidcConfig({
      PAPERCLIP_NEXTCLOUD_SSO_ENABLED: "true",
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: "http://example.test",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_ID: "client",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_SECRET: "secret",
    })).toThrow();
  });

  it("rejects insecure discovery", () => {
    expect(() => nextcloudOidcConfig({
      PAPERCLIP_NEXTCLOUD_SSO_ENABLED: "true",
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: "https://example.test",
      PAPERCLIP_NEXTCLOUD_OIDC_DISCOVERY_URL: "http://example.test",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_ID: "client",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_SECRET: "secret",
    })).toThrow();
  });
});

describe("Nextcloud signed tokens", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it("rejects invalid signatures, issuer, audience and expiry", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const { privateKey: otherKey } = await generateKeyPair("RS256");
    const jwk = { ...await exportJWK(publicKey), kid: "test", alg: "RS256", use: "sig" };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/keys")) return Response.json({ keys: [jwk] });
      return Response.json({ issuer: "https://example.test", jwks_uri: "https://example.test/keys" });
    }));
    const plugin = nextcloudOidcConfig({
      PAPERCLIP_NEXTCLOUD_SSO_ENABLED: "true",
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: "https://example.test",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_ID: "client",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_SECRET: "secret",
    })!;
    const getUserInfo = plugin.options.config[0]!.getUserInfo!;
    await withNonce(async (nonce) => {
    const sign = (issuer = "https://example.test", audience = "client", key = privateKey, expired = false, tokenNonce = nonce) =>
      new SignJWT({ sub: "stable", email: "u@example.test", groups: ["paperclip-access"], nonce: tokenNonce })
        .setProtectedHeader({ alg: "RS256", kid: "test" }).setIssuer(issuer)
        .setAudience(audience).setIssuedAt().setExpirationTime(expired ? 1 : "5m").sign(key);
    expect(await getUserInfo({ idToken: await sign() })).toMatchObject({ id: "stable" });
    for (const token of [
      await sign("https://wrong.test"), await sign(undefined, "wrong"),
      await sign(undefined, undefined, otherKey), await sign(undefined, undefined, privateKey, true),
      await sign(undefined, undefined, privateKey, false, "wrong"),
    ]) expect(await getUserInfo({ idToken: token })).toBeNull();
    });
  });

  it("binds userinfo to the signed subject when groups are not in the ID token", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = { ...await exportJWK(publicKey), kid: "test", alg: "RS256" };
    let subject = "stable";
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/keys")) return Response.json({ keys: [jwk] });
      if (String(url).endsWith("/userinfo")) {
        return Response.json({ sub: subject, email: "u@example.test", groups: ["paperclip-access"] });
      }
      return Response.json({
        issuer: "https://example.test", jwks_uri: "https://example.test/keys",
        userinfo_endpoint: "https://example.test/userinfo",
      });
    }));
    const plugin = nextcloudOidcConfig({
      PAPERCLIP_NEXTCLOUD_SSO_ENABLED: "true",
      PAPERCLIP_NEXTCLOUD_OIDC_ISSUER: "https://example.test",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_ID: "client",
      PAPERCLIP_NEXTCLOUD_OIDC_CLIENT_SECRET: "secret",
    })!;
    await withNonce(async (nonce) => {
    const token = await new SignJWT({ sub: "stable", nonce }).setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer("https://example.test").setAudience("client").setIssuedAt().setExpirationTime("5m").sign(privateKey);
    const getUserInfo = plugin.options.config[0]!.getUserInfo!;
    expect(await getUserInfo({ idToken: token, accessToken: "test" })).toMatchObject({ id: "stable" });
    subject = "other";
    expect(await getUserInfo({ idToken: token, accessToken: "test" })).toBeNull();
    });
  });
});

describe("Nextcloud identity policy", () => {
  const profile = { sub: "stable-id", email: "user@example.test", groups: ["paperclip-access"] };
  it("uses the subject without trusting email verification", () => {
    expect(nextcloudProfile("stable-id", profile)).toMatchObject({
      id: "stable-id", emailVerified: false,
    });
  });
  it("rejects a different subject or missing group", () => {
    expect(nextcloudProfile("other", profile)).toBeNull();
    expect(nextcloudProfile("stable-id", { ...profile, groups: [] })).toBeNull();
  });
});
