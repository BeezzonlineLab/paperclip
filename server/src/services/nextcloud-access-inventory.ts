import { previewNextcloudAccess, type NextcloudPreviewInput } from "./nextcloud-access-preview.js";
import { resolveNextcloudLinks, type NextcloudAccount, type NextcloudBinding } from "./nextcloud-linked-identities.js";
import type { NextcloudAccessSnapshot } from "./nextcloud-access-plan.js";
import type { NextcloudReaderConfig } from "./nextcloud-provisioning-reader.js";

export interface NextcloudInventoryInput {
  issuer: string;
  mapping: NextcloudAccessSnapshot["mapping"];
  bindings: NextcloudBinding[];
}

export interface NextcloudInventoryReader {
  accounts: (issuer: string) => Promise<NextcloudAccount[]>;
  managed: (issuer: string, companyIds: string[]) => Promise<Array<{ companyId: string; userId: string; subject: string }>>;
  instanceAdmins: (userIds: string[]) => Promise<string[]>;
  memberships: (companyIds: string[], userIds: string[]) => Promise<NextcloudAccessSnapshot["memberships"]>;
}

export async function previewLinkedNextcloudAccess(
  config: NextcloudReaderConfig,
  input: NextcloudInventoryInput,
  inventory: NextcloudInventoryReader,
  fetcher: typeof fetch = fetch,
) {
  const origin = new URL(config.baseUrl);
  const issuer = new URL(input.issuer);
  if (origin.protocol !== "https:" || issuer.protocol !== "https:" || origin.origin !== issuer.origin) {
    throw new Error("Nextcloud reader and issuer origins differ");
  }
  const accounts = await inventory.accounts(input.issuer);
  const links = resolveNextcloudLinks(input.issuer, input.bindings, accounts);
  const companies = input.mapping.map(entry => entry.companyId);
  const managed = await inventory.managed(input.issuer, companies);
  const orphaned = managed.filter(receipt => !accounts.some(account => account.providerId === "nextcloud" &&
    account.issuer === input.issuer && account.accountId === receipt.subject && account.userId === receipt.userId));
  const userIds = [...new Set(links.map(link => link.userId).concat(managed.map(r => r.userId)))];
  const memberships = await inventory.memberships(companies, userIds);
  const instanceAdminIds = await inventory.instanceAdmins(userIds);
  for (const member of memberships) {
    if (instanceAdminIds.includes(member.userId)) member.source = "manual";
  }
  // Orphans are revocation candidates only, never identity bindings for a grant.
  for (const receipt of orphaned) {
    const member = memberships.find(m => m.companyId === receipt.companyId && m.userId === receipt.userId);
    if (member?.source === "nextcloud" && !instanceAdminIds.includes(receipt.userId)) {
      member.orphaned = true;
    }
  }
  const preview: NextcloudPreviewInput = { mapping: input.mapping, links, memberships, instanceAdminIds };
  return previewNextcloudAccess(config, preview, fetcher);
}
