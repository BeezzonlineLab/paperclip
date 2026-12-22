export interface NextcloudBinding {
  uid: string;
  subject: string;
}

export interface NextcloudAccount {
  providerId: string;
  issuer: string;
  accountId: string;
  userId: string;
}

export function resolveNextcloudLinks(
  issuer: string,
  bindings: NextcloudBinding[],
  accounts: NextcloudAccount[],
): Array<NextcloudBinding & { userId: string }> {
  if (!issuer) throw new Error("Missing Nextcloud issuer");
  const uids = new Set<string>();
  const subjects = new Set<string>();
  const users = new Set<string>();
  const result: Array<NextcloudBinding & { userId: string }> = [];
  for (const binding of bindings) {
    // This deployment's Nextcloud OIDC issuer emits the Nextcloud UID as sub.
    // Other subject schemes require a separately verified resolver.
    if (!binding.uid || binding.uid !== binding.subject || uids.has(binding.uid) || subjects.has(binding.subject)) {
      throw new Error("Ambiguous Nextcloud binding");
    }
    uids.add(binding.uid);
    subjects.add(binding.subject);
    const matches = accounts.filter((account) => account.providerId === "nextcloud" &&
      account.issuer === issuer && account.accountId === binding.subject);
    if (matches.length > 1) throw new Error("Ambiguous Nextcloud account");
    const userId = matches[0]?.userId;
    if (!userId) continue;
    if (users.has(userId)) throw new Error("Ambiguous Paperclip user");
    users.add(userId);
    result.push({ ...binding, userId });
  }
  return result;
}
