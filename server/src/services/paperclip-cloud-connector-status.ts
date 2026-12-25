import {
  paperclipCloudConnectorEnrollmentStatus,
  type PaperclipCloudConnectorEnrollmentStatus,
} from "./paperclip-cloud-connector-enrollment.js";
import {
  createPaperclipCloudConnector,
  paperclipCloudConnectorConfigFromEnv,
} from "./paperclip-cloud-connector.js";
import { runtimePublicOrigin } from "./cloud-runtime-identity.js";

export async function reconcilePaperclipCloudConnectorEnrollmentStatus(
  env: NodeJS.ProcessEnv = process.env,
  request: typeof fetch = fetch,
  browserOrigin?: string,
): Promise<PaperclipCloudConnectorEnrollmentStatus> {
  const local = paperclipCloudConnectorEnrollmentStatus(env);
  if (!local.configured) return local;
  const config = paperclipCloudConnectorConfigFromEnv(env);
  if (!config) return { ...local, configured: false, status: "not_configured" };
  try {
    const status = await createPaperclipCloudConnector({ config, request }).getInstanceStatus();
    if (status === "active") {
      const origin = browserOrigin ?? runtimePublicOrigin(env);
      if (origin && !local.origins.includes(origin)) {
        return { ...local, configured: false, status: local.verificationUrl ? "pending" : "unverified" };
      }
      return { ...local, configured: true, status: "active" };
    }
    if (status === "suspended") return { ...local, configured: false, status: "suspended" };
    return { ...local, configured: false, status: "not_configured" };
  } catch {
    return { ...local, configured: false, status: "unverified" };
  }
}
