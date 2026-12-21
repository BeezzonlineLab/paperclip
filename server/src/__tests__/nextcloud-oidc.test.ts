import { describe, expect, it } from "vitest";
import { nextcloudOidcConfig, nextcloudProfile } from "../auth/nextcloud-oidc.js";

describe("Nextcloud OIDC configuration", () => {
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
