import { describe, expect, it } from "vitest";
import { resolveNextcloudLinks } from "../services/nextcloud-linked-identities.js";

const binding = { uid: "nc-uid", subject: "nc-uid" };
const account = { providerId: "nextcloud", issuer: "https://nc.test", accountId: "nc-uid", userId: "pc-id" };

describe("Nextcloud linked identities", () => {
  it("resolves only explicit bindings with the configured issuer and provider", () => {
    expect(resolveNextcloudLinks("https://nc.test", [binding], [account])).toEqual([{ ...binding, userId: "pc-id" }]);
    expect(resolveNextcloudLinks("https://nc.test", [binding], [{ ...account, issuer: "https://other.test" }])).toEqual([]);
    expect(resolveNextcloudLinks("https://nc.test", [binding], [{ ...account, providerId: "other" }])).toEqual([]);
  });

  it("rejects ambiguous bindings and duplicate account matches", () => {
    expect(() => resolveNextcloudLinks("https://nc.test", [binding, { ...binding, uid: "other" }], [account])).toThrow();
    expect(() => resolveNextcloudLinks("https://nc.test", [binding], [account, { ...account, userId: "other" }])).toThrow();
  });

  it("never guesses a link from UID or email", () => {
    expect(() => resolveNextcloudLinks("https://nc.test", [{ uid: "other", subject: "nc-uid" }], [account])).toThrow();
  });
});
