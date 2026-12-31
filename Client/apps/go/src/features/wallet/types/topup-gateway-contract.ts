// Additive UI contract for Gateway Top-up Orders (SP-06A / SP-07A coordination)
// Security rules:
// 1. Store only owner-bound orderId/provider/amount/bonus before redirect; NEVER store or log signed checkoutUrl.
// 2. Refresh wallet balance ONLY when order reaches terminal SUCCESS.
// 3. Stop polling on terminal states (SUCCESS, FAILED, CANCELLED, EXPIRED, DISPUTED).
// 4. Network timeouts during polling must NOT mark the order as failed.

export type TopupProvider = "VNPAY" | "MOMO";

export type TopupOrderStatus =
  | "PENDING"
  | "SUCCESS"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED"
  | "DISPUTED";

export interface TopupCatalogChannel {
  provider: string;
  displayName: string;
}

export interface TopupCatalogPackage {
  packageId: string;
  amount: number;
  bonusAmount: number;
  // Missing eligibility is legacy VNPAY only; an explicit empty list permits neither.
  eligibleProviders?: TopupProvider[];
}

export interface TopupCatalogResponse {
  channels: TopupCatalogChannel[];
  packages: TopupCatalogPackage[];
}

export interface CreateTopupOrderRequest {
  provider: TopupProvider;
  packageId: string;
}

export interface TopupOrderResponse {
  orderId: string;
  status: TopupOrderStatus;
  provider?: TopupProvider;
  amount: number;
  bonusAmount: number;
  expiresAt: string;
  checkoutUrl?: string | null;
}
