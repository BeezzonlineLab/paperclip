import { describe, expect, it } from "vitest";
import { buildWorkspaceRealizationRecord } from "../services/workspace-realization.js";

describe("workspace realization cwd", () => {
  it("prefers the realized path over stale provider and lease paths", () => {
    type Input = Parameters<typeof buildWorkspaceRealizationRecord>[0];
    const record = buildWorkspaceRealizationRecord({
      environment: { id: "env", driver: "plugin" } as Input["environment"],
      lease: { id: "lease", metadata: { remoteCwd: "/stale-lease", workspaceRealization: { authoritativeRoot: "/stale-root" } } } as Input["lease"],
      request: { source: { localPath: "/host" }, runtimeOverlay: {} } as Input["request"],
      realizedCwd: "/realized",
      providerMetadata: { remoteCwd: "/stale-provider", mode: "in_place" },
    });
    expect(record.remote.path).toBe("/realized");
    expect(record.authoritativeRoot).toBe("/realized");
  });
});
