import type { PaymentOrder, PaymentVerification } from './paymentsClient.ts';
import { BRAND_NAME } from '../../shared/brand.ts';

export interface RazorpayFailure {
  error?: {
    description?: string;
    reason?: string;
  };
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: Omit<PaymentVerification, 'paymentId'>) => void;
  modal: {
    ondismiss: () => void;
  };
}

interface RazorpayCheckout {
  open(): void;
  on(event: 'payment.failed', handler: (response: RazorpayFailure) => void): void;
}

interface RazorpayConstructor {
  new(options: RazorpayCheckoutOptions): RazorpayCheckout;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let checkoutScript: Promise<RazorpayConstructor> | null = null;

function razorpayConstructor(): RazorpayConstructor {
  if (!window.Razorpay) {
    throw new Error('Razorpay Checkout did not finish loading. Please try again.');
  }
  return window.Razorpay;
}

export function loadRazorpayCheckout(): Promise<RazorpayConstructor> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout is only available in a browser.'));
  }
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (checkoutScript) return checkoutScript;

  checkoutScript = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      try {
        resolve(razorpayConstructor());
      } catch (error) {
        checkoutScript = null;
        reject(error);
      }
    };
    script.onerror = () => {
      checkoutScript = null;
      reject(new Error('Unable to load Razorpay Checkout. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });
  return checkoutScript;
}

export function openRazorpayCheckout(
  Razorpay: RazorpayConstructor,
  order: PaymentOrder,
  description: string,
  onVerify: (response: Omit<PaymentVerification, 'paymentId'>) => void,
  onFailure: (message: string) => void,
  onDismiss: () => void,
): void {
  const checkout = new Razorpay({
    key: order.keyId,
    amount: order.amountPaise,
    currency: order.currency,
    name: BRAND_NAME,
    description,
    order_id: order.orderId,
    handler: onVerify,
    modal: { ondismiss: onDismiss },
  });
  checkout.on('payment.failed', (response) => {
    onFailure(response.error?.description || response.error?.reason || 'Razorpay could not complete the payment.');
  });
  checkout.open();
}
