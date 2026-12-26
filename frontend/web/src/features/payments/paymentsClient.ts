export type PaymentDirection = 'ALL' | 'SENT' | 'RECEIVED';
export type PaymentRuleScope = 'GLOBAL' | 'REGION' | 'ORG';

export interface PaymentRuleValues {
  paymentsEnabled: boolean;
  maxAmountPaise: number;
}

export interface PaymentOrderRequest {
  groupId: string;
  payeeId: string;
  /** Pays the user's share of this expense instead of the balance with the payee. */
  expenseId?: string;
}

export interface PaymentOrder {
  paymentId: string;
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: string;
  status: string;
}

export interface PaymentVerification {
  paymentId: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface PaymentReceipt {
  paymentId: string;
  receiptNumber: string;
  status: string;
  settlementId: string | null;
  notified: boolean;
}

export interface PaymentEntry {
  paymentId: string;
  groupId: string;
  payerId: string;
  payeeId: string;
  amountPaise: number;
  currency: string;
  receiptNumber: string;
  status: string;
  createdAt: string;
  paidAt: string | null;
  settlementId: string | null;
}

export interface PaymentScopedRule extends PaymentRuleValues {
  scope: PaymentRuleScope;
  scopeId: string;
}

export interface ListGroupPaymentsParams {
  direction?: PaymentDirection;
  receiptNumber?: string;
  limit?: number;
  offset?: number;
}

export interface PaymentsClient {
  getEffectiveRule(): Promise<PaymentRuleValues>;
  createOrder(request: PaymentOrderRequest, idempotencyKey: string): Promise<PaymentOrder>;
  verifyPayment(request: PaymentVerification): Promise<PaymentReceipt>;
  requestPayment(groupId: string, payerId: string): Promise<void>;
  listGroupPayments(groupId: string, params?: ListGroupPaymentsParams): Promise<PaymentEntry[]>;
  listAdminRules(): Promise<PaymentScopedRule[]>;
  updateAdminRule(
    scope: PaymentRuleScope,
    scopeId: string,
    values: PaymentRuleValues,
  ): Promise<PaymentScopedRule>;
}

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (!response.ok) {
    let message: string | undefined;
    try {
      const payload = await response.json() as { message?: string };
      message = payload.message;
    } catch {
      message = undefined;
    }
    throw new Error(message || `${fallbackMessage} (${response.status}).`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function createPaymentsClient(
  authorizedFetch: AuthorizedFetch,
  apiBaseUrl: string,
): PaymentsClient {
  const root = apiBaseUrl.trim().replace(/\/+$/, '');

  return {
    async getEffectiveRule() {
      const response = await authorizedFetch(`${root}/payment/rules/effective`);
      return parseJsonOrThrow<PaymentRuleValues>(response, 'Unable to load payment settings.');
    },

    async createOrder(request, idempotencyKey) {
      const response = await authorizedFetch(`${root}/payments/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(request),
      });
      return parseJsonOrThrow<PaymentOrder>(response, 'Unable to create payment order.');
    },

    async verifyPayment(request) {
      const response = await authorizedFetch(`${root}/payments/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      return parseJsonOrThrow<PaymentReceipt>(response, 'Unable to verify payment.');
    },

    async requestPayment(groupId, payerId) {
      const response = await authorizedFetch(
        `${root}/groups/${encodeURIComponent(groupId)}/payments/request`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payerId }),
        },
      );
      await parseJsonOrThrow<void>(response, 'Unable to request payment.');
    },

    async listGroupPayments(groupId, params = {}) {
      const query = new URLSearchParams();
      if (params.direction) query.set('direction', params.direction);
      if (params.receiptNumber?.trim()) query.set('receiptNumber', params.receiptNumber.trim());
      if (params.limit !== undefined) query.set('limit', String(params.limit));
      if (params.offset !== undefined) query.set('offset', String(params.offset));
      const suffix = query.size ? `?${query.toString()}` : '';
      const response = await authorizedFetch(
        `${root}/groups/${encodeURIComponent(groupId)}/payments${suffix}`,
      );
      return parseJsonOrThrow<PaymentEntry[]>(response, 'Unable to load payment history.');
    },

    async listAdminRules() {
      const response = await authorizedFetch(`${root}/admin/payment/rules`);
      return parseJsonOrThrow<PaymentScopedRule[]>(response, 'Unable to load payment rules.');
    },

    async updateAdminRule(scope, scopeId, values) {
      const response = await authorizedFetch(
        `${root}/admin/payment/rules/${encodeURIComponent(scope)}/${encodeURIComponent(scopeId)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(values),
        },
      );
      return parseJsonOrThrow<PaymentScopedRule>(response, 'Unable to save payment rules.');
    },
  };
}
