import { planNextcloudAccess, type NextcloudAccessSnapshot } from "./nextcloud-access-plan.js";
import { lookupNextcloudUser, type NextcloudReaderConfig } from "./nextcloud-provisioning-reader.js";

export interface NextcloudPreviewInput {
  mapping: NextcloudAccessSnapshot["mapping"];
  // Supplied by a trusted resolver, never inferred from email or OIDC subject syntax.
  links: Array<{ uid: string; subject: string; userId: string }>;
  memberships: NextcloudAccessSnapshot["memberships"];
  instanceAdminIds?: string[];
}

export async function previewNextcloudAccess(
  config: NextcloudReaderConfig,
  input: NextcloudPreviewInput,
  fetcher: typeof fetch = fetch,
) {
  const uids = new Set<string>();
  const subjects = new Set<string>();
  const userIds = new Set<string>();
  for (const link of input.links) {
    if (!link.uid || link.uid !== link.subject || !link.userId || uids.has(link.uid) ||
        subjects.has(link.subject) || userIds.has(link.userId)) throw new Error("Ambiguous Nextcloud identity link");
    uids.add(link.uid);
    subjects.add(link.subject);
    userIds.add(link.userId);
  }
  const users: NextcloudAccessSnapshot["users"] = [];
  // Bound requests to one at a time; any failure discards the entire preview.
  for (const link of input.links) {
    const user = await lookupNextcloudUser(config, link.uid, fetcher);
    users.push({ subject: link.subject, userId: link.userId, enabled: user?.enabled ?? false, groups: user?.groups ?? [],
      instanceAdmin: input.instanceAdminIds?.includes(link.userId) });
  }
  return planNextcloudAccess({ complete: true, mapping: input.mapping, users, memberships: input.memberships });
}
