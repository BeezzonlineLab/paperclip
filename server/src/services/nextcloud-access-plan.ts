export interface NextcloudAccessSnapshot {
  complete: boolean;
  mapping: Array<{ groupId: string; companyId: string }>;
  users: Array<{ subject: string; userId: string | null; enabled: boolean; groups: string[]; instanceAdmin?: boolean }>;
  memberships: Array<{ userId: string; companyId: string; role: string; source: "nextcloud" | "manual"; status?: string; orphaned?: boolean; subject?: string; conflict?: boolean }>;
}

export interface NextcloudAccessAction {
  action: "add" | "remove" | "restore" | "conflict";
  userId: string;
  companyId: string;
  role: "viewer";
}

// Inputs must come from complete, authenticated snapshots and explicit OIDC links.
export function planNextcloudAccess(input: NextcloudAccessSnapshot): NextcloudAccessAction[] {
  if (!input.complete) throw new Error("Incomplete Nextcloud access snapshot");
  const actions: NextcloudAccessAction[] = [];
  const userIds = new Set<string>();
  const subjects = new Set<string>();
  const companies = new Set<string>();
  for (const entry of input.mapping) {
    if (!entry.groupId || !entry.companyId || companies.has(entry.companyId)) {
      throw new Error("Invalid or duplicate company mapping");
    }
    companies.add(entry.companyId);
  }
  const memberships = new Map<string, NextcloudAccessSnapshot["memberships"][number]>();
  const key = (userId: string, companyId: string) => JSON.stringify([userId, companyId]);
  for (const membership of input.memberships) {
    const id = key(membership.userId, membership.companyId);
    if (memberships.has(id)) throw new Error("Duplicate membership");
    memberships.set(id, membership);
    if (membership.conflict && companies.has(membership.companyId)) {
      actions.push({ action: "conflict", userId: membership.userId, companyId: membership.companyId, role: "viewer" });
    }
  }
  for (const user of input.users) {
    if (!user.subject || subjects.has(user.subject) || (user.userId && userIds.has(user.userId))) {
      throw new Error("Ambiguous identity link");
    }
    subjects.add(user.subject);
    if (!user.userId) continue;
    userIds.add(user.userId);
    if (user.instanceAdmin) continue;
    const eligible = user.enabled && user.groups.includes("paperclip-access");
    for (const entry of input.mapping) {
      const current = memberships.get(key(user.userId, entry.companyId));
      if (current?.source === "nextcloud" && (current.orphaned || (current.subject && current.subject !== user.subject))) continue;
      const desired = eligible && user.groups.includes(entry.groupId);
      if (desired && !current) {
        actions.push({ action: "add", userId: user.userId, companyId: entry.companyId, role: "viewer" });
      } else if (desired && current?.source === "nextcloud" && current.role === "viewer" && current.status === "suspended") {
        actions.push({ action: "restore", userId: user.userId, companyId: entry.companyId, role: "viewer" });
      } else if (!desired && current?.source === "nextcloud" && current.role === "viewer" &&
          (current.status === undefined || current.status === "active")) {
        actions.push({ action: "remove", userId: user.userId, companyId: entry.companyId, role: "viewer" });
      }
    }
  }
  for (const membership of input.memberships) {
    if (membership.source === "nextcloud" && companies.has(membership.companyId) &&
        !userIds.has(membership.userId) && !membership.orphaned) {
      throw new Error("Missing managed identity in snapshot");
    }
    if (membership.orphaned && membership.source === "nextcloud" && membership.role === "viewer" &&
        membership.status === "active" && companies.has(membership.companyId)) {
      actions.push({ action: "remove", userId: membership.userId, companyId: membership.companyId, role: "viewer" });
    }
  }
  return actions;
}
