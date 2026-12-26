import { useState } from 'react';
import { Alert, Button } from '../../components/ui/index.ts';
import type { PaymentReceipt, PaymentsClient, PaymentVerification } from './paymentsClient.ts';
import { loadRazorpayCheckout, openRazorpayCheckout } from './razorpayCheckout.ts';

/** What is paid online: the balance with a member, or the user's share of one expense. */
export interface CheckoutTarget {
  payeeId: string;
  /** In rupees, to show; Payment Service decides the amount itself. */
  amount: number;
  expenseId?: string;
}

interface CheckoutFlow {
  target: CheckoutTarget;
  idempotencyKey: string;
  phase: 'starting' | 'checkout' | 'verifying' | 'order-failed' | 'verification-failed' | 'failure' | 'success';
  message?: string;
  verification?: PaymentVerification;
  receipt?: PaymentReceipt;
}

export interface OnlineCheckout {
  flow: CheckoutFlow | null;
  /** While money may be moving; nothing may be closed then. */
  busy: boolean;
  begin: (target: CheckoutTarget, idempotencyKey?: string) => Promise<void>;
  verify: (verification: PaymentVerification) => Promise<void>;
  close: () => void;
}

/** One Razorpay payment at a time: making the order, the checkout window, and recording the payment. */
export function useOnlineCheckout(client: PaymentsClient, groupId: string, onPaid: () => void): OnlineCheckout {
  const [flow, setFlow] = useState<CheckoutFlow | null>(null);
  const update = (changes: Partial<CheckoutFlow>) => setFlow((current) => (current ? { ...current, ...changes } : current));

  async function verify(verification: PaymentVerification) {
    update({ phase: 'verifying', verification });
    try {
      const receipt = await client.verifyPayment(verification);
      update({ phase: 'success', receipt });
      onPaid();
    } catch (error) {
      update({
        phase: 'verification-failed',
        message: error instanceof Error ? error.message : 'Payment verification is pending.',
      });
    }
  }

  async function begin(target: CheckoutTarget, idempotencyKey: string = crypto.randomUUID()) {
    setFlow({ target, idempotencyKey, phase: 'starting' });
    try {
      const order = await client.createOrder(
        { groupId, payeeId: target.payeeId, ...(target.expenseId ? { expenseId: target.expenseId } : {}) },
        idempotencyKey,
      );
      if (order.status !== 'CREATED') {
        throw new Error('This order is not open for checkout. Retry verification if you already completed payment.');
      }
      const Razorpay = await loadRazorpayCheckout();
      update({ phase: 'checkout' });
      openRazorpayCheckout(
        Razorpay,
        order,
        target.expenseId ? 'Share of an expense' : 'Settle group balance',
        (response) => void verify({ paymentId: order.paymentId, ...response }),
        (message) => update({ phase: 'failure', message }),
        () =>
          setFlow((current) =>
            current?.phase === 'checkout'
              ? { ...current, phase: 'failure', message: 'Checkout was closed before payment completed.' }
              : current,
          ),
      );
    } catch (error) {
      update({ phase: 'order-failed', message: error instanceof Error ? error.message : 'Unable to start checkout.' });
    }
  }

  return {
    flow,
    busy: flow !== null && ['starting', 'checkout', 'verifying'].includes(flow.phase),
    begin,
    verify,
    close: () => setFlow(null),
  };
}

/** How the payment is going, and what can be done about it. */
export function OnlineCheckoutStatus({ checkout, onDone }: { checkout: OnlineCheckout; onDone: (paid: boolean) => void }) {
  const { flow, begin, verify } = checkout;
  if (!flow) return null;
  const { phase, message, target, idempotencyKey, verification, receipt } = flow;
  return (
    <>
      {phase === 'starting' && <p role="status">Preparing secure checkout…</p>}
      {phase === 'checkout' && <p role="status">Complete your payment in the Razorpay checkout window.</p>}
      {phase === 'verifying' && <p role="status">Payment received by checkout. Verifying and recording it…</p>}
      {phase === 'order-failed' && (
        <div className="cu-groups-stack">
          <Alert tone="danger" title="Could not start checkout">{message}</Alert>
          <p>Retrying uses the same request key to avoid creating a duplicate order.</p>
          <div className="cu-groups-actions">
            <Button variant="secondary" onClick={() => onDone(false)}>Close</Button>
            <Button onClick={() => void begin(target, idempotencyKey)}>Retry checkout</Button>
          </div>
        </div>
      )}
      {phase === 'verification-failed' && (
        <div className="cu-groups-stack">
          <Alert tone="warning" title="Payment verification pending">{message}</Alert>
          <p>Do not pay again. Retry verification for this checkout.</p>
          {verification && <Button onClick={() => void verify(verification)}>Retry verification</Button>}
        </div>
      )}
      {phase === 'failure' && (
        <div className="cu-groups-stack">
          <Alert tone="danger" title="Payment not completed">{message}</Alert>
          <p>You can close this message and try checkout again.</p>
        </div>
      )}
      {phase === 'success' && (
        <Alert tone="success" title="Payment successful">
          Receipt {receipt?.receiptNumber} · {receipt?.status}
        </Alert>
      )}
      {(phase === 'failure' || phase === 'success') && (
        <div className="cu-groups-actions">
          {phase === 'failure' && (
            <Button variant="secondary" onClick={() => void begin(target)}>Try again</Button>
          )}
          <Button onClick={() => onDone(phase === 'success')}>Done</Button>
        </div>
      )}
    </>
  );
}
