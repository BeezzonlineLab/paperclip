export interface ManagedAccessRequest {
  companyId: string;
  userId: string;
  issuer: string;
  subject: string;
  desired: boolean;
  instanceAdmin?: boolean;
  requireUnlinked?: boolean;
}

export interface ManagedAccessState {
  companyId: string;
  userId: string;
  membershipId: string;
  role: string;
  status: string;
  revision: string;
  grantsMatchViewerDefaults: boolean;
  instanceAdmin: boolean;
}

export interface ManagedAccessReceipt {
  membershipId: string;
  revision: string;
  issuer: string;
  subject: string;
}

export function decideManagedAccess(
  request: ManagedAccessRequest,
  state: ManagedAccessState | null,
  receipt: ManagedAccessReceipt | null,
): "create_viewer" | "remove_managed" | "restore_managed" | "preserve" | "conflict" {
  if (!request.companyId || !request.userId || !request.issuer || !request.subject) return "conflict";
  if (request.instanceAdmin) return "conflict";
  if (!state) return receipt ? "conflict" : request.desired ? "create_viewer" : "preserve";
  if (state.companyId !== request.companyId || state.userId !== request.userId) return "conflict";
  if (!receipt) return "preserve";
  if (receipt.membershipId !== state.membershipId || receipt.revision !== state.revision ||
      receipt.issuer !== request.issuer || receipt.subject !== request.subject ||
      state.role !== "viewer" || !["active", "suspended"].includes(state.status) || !state.grantsMatchViewerDefaults || state.instanceAdmin) {
    return "conflict";
  }
  if (state.status === "suspended") return request.desired ? "restore_managed" : "preserve";
  return request.desired ? "preserve" : "remove_managed";
}
