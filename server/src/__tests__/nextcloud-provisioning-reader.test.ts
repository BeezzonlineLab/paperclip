import { describe, expect, it, vi } from "vitest";
import { lookupNextcloudUser, readNextcloudUser } from "../services/nextcloud-provisioning-reader.js";

const config = { baseUrl: "https://cloud.example.test", username: "reader", appPassword: "secret" };
const response = (data: unknown, statuscode = 100) => Response.json({
  ocs: { meta: { status: statuscode === 100 ? "ok" : "failure", statuscode }, data },
});
const reader = () => response({ id: "reader", groups: ["admin"] });

describe("Nextcloud provisioning reader", () => {
  it("uses only the scoped endpoint and rejects unexpected groups or reader identity", async () => {
    const scoped = { ...config, mode: "scoped" as const, groups: ["KDL", "paperclip-access"] };
    const fetcher = vi.fn(async (_url: string | URL | Request) => Response.json({ version: 1, reader: "reader", uid: "uid-1",
      exists: true, enabled: true, groups: ["KDL"] }));
    expect(await lookupNextcloudUser(scoped, "uid-1", fetcher)).toEqual({ uid: "uid-1", enabled: true, groups: ["KDL"] });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://cloud.example.test/index.php/apps/paperclip_access/api/v1/users/uid-1");
    for (const data of [{ version: 1, reader: "other", uid: "uid-1", exists: false },
      { version: 1, reader: "reader", uid: "uid-1", exists: true, enabled: true, groups: ["admin"] }]) {
      await expect(lookupNextcloudUser(scoped, "uid-1", async () => Response.json(data))).rejects.toThrow();
    }
    expect(await lookupNextcloudUser(scoped, "uid-1", async () => Response.json({
      version: 1, reader: "reader", uid: "uid-1", exists: false,
    }))).toBeNull();
  });
  it("reads only the requested user and validates the OCS identity", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => String(url).includes("/cloud/user?")
      ? reader() : response({ id: "uid-1", enabled: true, groups: ["KDL", "paperclip-access"] }));
    expect(await readNextcloudUser(config, "uid-1", fetcher)).toEqual({
      uid: "uid-1", enabled: true, groups: ["KDL", "paperclip-access"],
    });
    expect(fetcher).toHaveBeenCalledWith("https://cloud.example.test/ocs/v1.php/cloud/users/uid-1?format=json",
      expect.objectContaining({ method: "GET", redirect: "error" }));
  });

  it("rejects OCS failures, mismatched identities and incomplete data", async () => {
    for (const result of [response({}, 997), response({ id: "other", enabled: true, groups: [] }),
      response({ id: "uid-1", enabled: true }), response({ id: "uid-1", groups: [] }),
      Response.json({}, { status: 401 })]) {
      await expect(readNextcloudUser(config, "uid-1", async url => String(url).includes("/cloud/user?") ? reader() : result)).rejects.toThrow();
    }
  });

  it("rejects subadmins, mismatched readers and incomplete visibility", async () => {
    for (const identity of [{ id: "reader", groups: ["KDL"] }, { id: "other", groups: ["admin"] }, { id: "reader" }]) {
      const fetcher = vi.fn(async () => response(identity));
      await expect(readNextcloudUser(config, "uid-1", fetcher)).rejects.toThrow(/visibility/);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("recognizes only the authenticated OCS missing-user response", async () => {
    const missing = () => Response.json({ ocs: { meta: { status: "failure", statuscode: 998, message: "User does not exist" }, data: [] } });
    const fetcher = async (url: string | URL | Request) => String(url).includes("/cloud/user?") ? reader() : missing();
    expect(await lookupNextcloudUser(config, "gone", fetcher)).toBeNull();
    await expect(readNextcloudUser(config, "gone", fetcher)).rejects.toThrow();
    for (const result of [Response.json({ ocs: { meta: { status: "failure", statuscode: 998, message: "Forbidden" }, data: [] } }),
      Response.json({}, { status: 404 })]) {
      await expect(lookupNextcloudUser(config, "gone", async url => String(url).includes("/cloud/user?") ? reader() : result)).rejects.toThrow();
    }
  });

  it("rejects insecure origins and path traversal before making requests", async () => {
    const fetcher = vi.fn(async () => response({}));
    await expect(readNextcloudUser({ ...config, baseUrl: "http://cloud.example.test" }, "uid-1", fetcher)).rejects.toThrow();
    await expect(readNextcloudUser(config, "..", fetcher)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
