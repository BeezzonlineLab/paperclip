import { describe, expect, it, vi } from "vitest";
import { previewNextcloudAccess } from "../services/nextcloud-access-preview.js";

const config = { baseUrl: "https://cloud.example.test", username: "reader", appPassword: "secret" };
const input = {
  mapping: [{ groupId: "KDL", companyId: "kdl" }],
  links: [{ uid: "nc-uid", subject: "nc-uid", userId: "pc-id" }],
  memberships: [],
};

describe("Nextcloud access preview", () => {
  it("uses explicitly verified links and only returns a plan", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => Response.json({ ocs: {
      meta: { status: "ok", statuscode: 100 }, data: String(url).includes("/cloud/user?")
        ? { id: "reader", groups: ["admin"] } : { id: "nc-uid", enabled: true, groups: ["paperclip-access", "KDL"] },
    } }));
    expect(await previewNextcloudAccess(config, input, fetcher)).toEqual([
      { action: "add", userId: "pc-id", companyId: "kdl", role: "viewer" },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("aborts on a failed read without returning a partial plan", async () => {
    const fetcher = vi.fn(async () => Response.json({}, { status: 403 }));
    await expect(previewNextcloudAccess(config, input, fetcher)).rejects.toThrow();
  });

  it("rejects duplicate UID bindings before accessing Nextcloud", async () => {
    const fetcher = vi.fn();
    await expect(previewNextcloudAccess(config, { ...input, links: [
      ...input.links, { uid: "nc-uid", subject: "other", userId: "other" },
    ] }, fetcher)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
