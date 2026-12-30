import QRCode from 'qrcode';
import type { UpiChannel } from '../types';

export const SUPPORTED_UPI_APPS = [
  'Google Pay',
  'PhonePe',
  'Paytm',
  'BHIM UPI',
  'Other UPI Apps',
] as const;

/**
 * Validates standard NPCI UPI VPA / UPI ID format (e.g. shopname@okaxis, store@ybl, merchant@upi).
 */
export function isValidMerchantUpiId(vpa: string): boolean {
  const clean = vpa.trim();
  if (clean.length < 5 || clean.length > 100) return false;
  return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/.test(clean);
}

/**
 * Normalizes a customer-submitted UPI Transaction Reference Number (UTR) to uppercase alphanumeric.
 */
export function normalizeUtrNumber(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Validates a UPI Transaction Reference Number (UTR / UPI Ref No.).
 * Standard Indian UPI UTRs are 12 numeric digits, while some bank/app refs use 8–35 alphanumeric chars.
 */
export function isValidUtrNumber(raw: string): boolean {
  const normalized = normalizeUtrNumber(raw);
  return /^[A-Z0-9]{8,35}$/.test(normalized);
}

/**
 * Generates a unique order reference number (e.g. KS-482917) suitable for UPI `tr` & `tn` parameters.
 */
export function generateUniqueOrderNumber(): string {
  const suffix = Math.floor(100000 + Math.random() * 900000);
  return `KS-${suffix}`;
}

/**
 * Formats an INR bill amount cleanly for display (keeps exact paise when non-zero, drops .00 for whole rupees).
 */
export function formatExactInr(amount: number): string {
  const rounded = Math.round(Math.max(0, Number(amount) || 0) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

/**
 * Formats an exact positive INR amount as NPCI-standard 2-decimal `am` parameter (e.g. "245.50").
 */
export function formatUpiAmountParam(amount: number): string {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error('Order total must be greater than ₹0.00 to pay with UPI.');
  }
  return (Math.round(numericAmount * 100) / 100).toFixed(2);
}

export interface BuildUpiPaymentUriParams {
  merchantUpiId: string;
  merchantName: string;
  amount: number;
  orderRef: string;
  note?: string;
}

function buildDynamicUpiQueryParts(params: BuildUpiPaymentUriParams): string[] {
  const pa = params.merchantUpiId.trim();
  if (!pa) {
    throw new Error('This shop has not set up UPI yet');
  }
  if (!isValidMerchantUpiId(pa)) {
    throw new Error(
      'Invalid UPI ID (VPA) configured for this shop. Please use Cash on Delivery.'
    );
  }
  const pn = (params.merchantName.trim() || 'KiranaSetu Store').slice(0, 80);
  const am = formatUpiAmountParam(params.amount);
  const tr = params.orderRef.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 35);
  if (!tr) {
    throw new Error('Order reference is required for dynamic UPI payment.');
  }
  const tn = (params.note?.trim() || `Order ${tr}`).slice(0, 80);

  // Standard NPCI UPI deep-link parameters with proper URL encoding:
  // upi://pay?pa=<VPA>&pn=<encoded shop name>&am=<total with 2 decimals>&cu=INR&tr=<encoded orderId>&tn=<encoded description>
  return [
    `pa=${encodeURIComponent(pa).replace(/%40/g, '@')}`,
    `pn=${encodeURIComponent(pn)}`,
    `am=${am}`,
    'cu=INR',
    `tr=${encodeURIComponent(tr)}`,
    `tn=${encodeURIComponent(tn)}`,
  ];
}

/**
 * Builds an open-amount merchant UPI URI (no hardcoded or fixed amount) for merchant QR previews.
 */
export function buildMerchantUpiQrUri(params: {
  merchantUpiId: string;
  merchantName: string;
}): string {
  const pa = params.merchantUpiId.trim();
  if (!pa) {
    throw new Error('This shop has not set up UPI yet');
  }
  if (!isValidMerchantUpiId(pa)) {
    throw new Error(
      'Invalid UPI ID (VPA) configured for this shop. Please enter a valid VPA.'
    );
  }
  const pn = (params.merchantName.trim() || 'KiranaSetu Store').slice(0, 80);
  return `upi://pay?pa=${encodeURIComponent(pa).replace(/%40/g, '@')}&pn=${encodeURIComponent(pn)}&cu=INR`;
}

/**
 * Builds an NPCI-standard dynamic UPI payment URI:
 * upi://pay?pa=<VPA>&pn=<encoded shop name>&am=<total with 2 decimals>&cu=INR&tr=<orderId>&tn=<encoded description>
 */
export function buildUpiPaymentUri(params: BuildUpiPaymentUriParams): string {
  const queryParts = buildDynamicUpiQueryParts(params);
  return `upi://pay?${queryParts.join('&')}`;
}

/**
 * Converts a standard `upi://pay?...` deep link into an app-specific UPI deep link.
 * - Google Pay: tez://upi/pay?...
 * - PhonePe: phonepe://pay?...
 * - Paytm: paytmmp://pay?...
 * - BHIM UPI: intent://pay?...#Intent;scheme=upi;package=in.org.npci.upiapp;end on Android (or upi://pay fallback)
 * - Any UPI App (Other UPI Apps): upi://pay?... (opens native Android UPI app chooser)
 */
export function buildUpiAppDeepLinkFromUri(
  channel: UpiChannel,
  upiUri: string
): string {
  const { isAndroid } = detectMobileDevice();
  switch (channel) {
    case 'Google Pay':
      return upiUri.replace(/^upi:\/\/pay/, 'tez://upi/pay');
    case 'PhonePe':
      return upiUri.replace(/^upi:\/\/pay/, 'phonepe://pay');
    case 'Paytm':
      return upiUri.replace(/^upi:\/\/pay/, 'paytmmp://pay');
    case 'BHIM UPI':
      if (isAndroid) {
        const qIndex = upiUri.indexOf('?');
        const query = qIndex >= 0 ? upiUri.slice(qIndex + 1) : '';
        return `intent://pay${query ? `?${query}` : ''}#Intent;scheme=upi;package=in.org.npci.upiapp;end`;
      }
      return upiUri;
    case 'Other UPI Apps':
    case 'UPI ID / QR':
    default:
      return upiUri;
  }
}

/**
 * Builds a direct mobile deep link for a selected UPI app while preserving the exact NPCI payment parameters.
 */
export function buildUpiAppDeepLink(
  channel: UpiChannel,
  params: BuildUpiPaymentUriParams
): string {
  return buildUpiAppDeepLinkFromUri(channel, buildUpiPaymentUri(params));
}

/**
 * Parses standard NPCI query parameters from a `upi://pay?...`, app-specific, or Android `intent://` UPI URI.
 */
export function parseUpiPaymentUri(uri: string): Record<string, string> {
  const qIndex = uri.indexOf('?');
  if (qIndex === -1) return {};
  const hashIndex = uri.indexOf('#', qIndex);
  const rawQuery =
    hashIndex >= 0 ? uri.slice(qIndex + 1, hashIndex) : uri.slice(qIndex + 1);
  const search = new URLSearchParams(rawQuery);
  const result: Record<string, string> = {};
  search.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

/**
 * Detects whether the user is on a mobile/touch device so checkout chooses the
 * mobile UPI app intent flow vs desktop scannable dynamic QR flow.
 */
export function detectMobileDevice(): {
  isMobile: boolean;
  isAndroid: boolean;
  isIos: boolean;
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isMobile: false, isAndroid: false, isIos: false };
  }
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMobileUa =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isCoarseNarrowViewport =
    Boolean(window.matchMedia?.('(pointer: coarse)').matches) &&
    window.innerWidth <= 900;
  return {
    isMobile: isMobileUa || isAndroid || isIos || isCoarseNarrowViewport,
    isAndroid,
    isIos,
  };
}

export interface LaunchUpiDeepLinkOptions {
  channel: UpiChannel;
  baseUpiUri: string;
  skipNavigation?: boolean;
  onAppOpened?: (deepLink: string) => void;
  onReturnFromApp?: () => void;
  onAppNotOpened?: (deepLink: string) => void;
}

/**
 * Launches a UPI app deep link on user tap and monitors browser visibility/focus lifecycle
 * to detect (1) app-not-installed / failed redirect and (2) customer return back to KiranaSetu.
 */
export function launchUpiDeepLinkWithDetection(
  options: LaunchUpiDeepLinkOptions
): { deepLink: string; cleanup: () => void } {
  const deepLink = buildUpiAppDeepLinkFromUri(
    options.channel,
    options.baseUpiUri
  );
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { deepLink, cleanup: () => {} };
  }

  let appOpened = false;
  let cleanedUp = false;
  let launchTimer: ReturnType<typeof setTimeout> | null = null;

  const removeLaunchListeners = () => {
    window.removeEventListener('blur', handleAppSwitch);
    window.removeEventListener('pagehide', handleAppSwitch);
    document.removeEventListener('visibilitychange', handleLaunchVisibility);
  };

  const removeReturnListeners = () => {
    window.removeEventListener('focus', handleReturnToBrowser);
    document.removeEventListener('visibilitychange', handleReturnVisibility);
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (launchTimer) {
      clearTimeout(launchTimer);
      launchTimer = null;
    }
    removeLaunchListeners();
    removeReturnListeners();
  };

  const handleReturnToBrowser = () => {
    if (cleanedUp) return;
    removeReturnListeners();
    options.onReturnFromApp?.();
  };

  const handleReturnVisibility = () => {
    if (document.visibilityState === 'visible') {
      handleReturnToBrowser();
    }
  };

  const handleAppSwitch = () => {
    if (appOpened || cleanedUp) return;
    appOpened = true;
    if (launchTimer) {
      clearTimeout(launchTimer);
      launchTimer = null;
    }
    removeLaunchListeners();
    options.onAppOpened?.(deepLink);
    window.addEventListener('focus', handleReturnToBrowser);
    document.addEventListener('visibilitychange', handleReturnVisibility);
  };

  const handleLaunchVisibility = () => {
    if (document.visibilityState === 'hidden') {
      handleAppSwitch();
    }
  };

  window.addEventListener('blur', handleAppSwitch);
  window.addEventListener('pagehide', handleAppSwitch);
  document.addEventListener('visibilitychange', handleLaunchVisibility);

  launchTimer = setTimeout(() => {
    removeLaunchListeners();
    if (!appOpened && !cleanedUp && document.visibilityState === 'visible') {
      removeReturnListeners();
      options.onAppNotOpened?.(deepLink);
    }
  }, 1800);

  if (!options.skipNavigation) {
    try {
      const anchor = document.createElement('a');
      anchor.href = deepLink;
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch {
      window.location.href = deepLink;
    }
  }

  return { deepLink, cleanup };
}

/**
 * Generates a crisp, scannable dynamic UPI QR code Data URL directly in the browser.
 */
export async function generateUpiQrDataUrl(upiUri: string): Promise<string> {
  return QRCode.toDataURL(upiUri, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#1F241F',
      light: '#FFFFFF',
    },
  });
}

const ALLOWED_SCREENSHOT_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Uploads an optional customer UPI payment screenshot to the authenticated server endpoint
 * and returns a safe relative URL (`/assets/payment-proofs/...`) for Firestore order storage.
 */
export async function uploadPaymentScreenshot(
  firebaseIdToken: string,
  file: File
): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_SCREENSHOT_TYPES.has(mime)) {
    throw new Error('Please choose a JPG, PNG, or WEBP screenshot image.');
  }
  if (file.size <= 0 || file.size > MAX_SCREENSHOT_BYTES) {
    throw new Error('Payment screenshot must be under 4 MB.');
  }

  const dataUrl = await readFileAsDataUrl(file);
  const res = await fetch('/api/payments/upload-proof', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${firebaseIdToken}`,
    },
    body: JSON.stringify({
      imageBase64: dataUrl,
      mimeType: mime,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
  };
  if (!res.ok || typeof payload.url !== 'string') {
    throw new Error(
      payload.error || 'Could not upload payment screenshot. Please try again.'
    );
  }
  return payload.url;
}
