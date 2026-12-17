import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  Minus,
  PackageCheck,
  Plus,
  QrCode,
  RefreshCw,
  ShoppingBasket,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { Product, StockMatrix } from '../data/products';
import { ProductImage } from './ProductImage';
import {
  FULFILMENT_OPTIONS,
  FulfilmentMode,
  getStoreMeta,
  STORES,
  StoreId,
  StoreInfo,
} from '../data/stores';
import {
  findCompleteFulfilmentShops,
  StockQtyResolver,
} from '../utils/chithaMatcher';
import {
  computeLinePrice,
  formatBaseQty,
  formatPricePerUnit,
} from '../utils/unitMath';
import {
  evaluateLiveShopStatus,
  formatScheduledDisplay,
  getAvailableScheduleDates,
  getAvailableTimeSlotsForDate,
  isValidShopSlot,
} from '../utils/shopHours';
import {
  cancelPendingUpiOrder,
  createPendingUpiOrder,
  fetchLatestOrderStatusFromServer,
  markUpiOrderAsPaid,
  markUpiOrderPaymentFailed,
  placeTrackedOrder,
  retryPendingUpiOrder,
} from '../services/kiranaDb';
import { formatFirestoreErrorForUi } from '../firebase';
import {
  buildUpiAppDeepLinkFromUri,
  buildUpiPaymentUri,
  detectMobileDevice,
  formatExactInr,
  generateUniqueOrderNumber,
  generateUpiQrDataUrl,
  isValidMerchantUpiId,
  launchUpiDeepLinkWithDetection,
} from '../services/upiPayments';
import {
  CartItem,
  CustomerProfile,
  KiranaOrderItem,
  Language,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PlacedOrder,
  ProductUnitConfig,
  ScheduleType,
  ShopOwnershipDoc,
  ShopServiceability,
  UpiChannel,
  UserLocation,
} from '../types';

const UPI_APP_OPTIONS: Array<{
  id: UpiChannel;
  labelEn: string;
  labelKn: string;
  badgeText: string;
  badgeBg: string;
  badgeFg: string;
}> = [
  {
    id: 'Google Pay',
    labelEn: 'Google Pay',
    labelKn: 'ಗೂಗಲ್ ಪೇ',
    badgeText: 'G',
    badgeBg: '#EBF3FE',
    badgeFg: '#1A56DB',
  },
  {
    id: 'PhonePe',
    labelEn: 'PhonePe',
    labelKn: 'ಫೋನ್‌ಪೇ',
    badgeText: 'Pe',
    badgeBg: '#F3EEFB',
    badgeFg: '#5F259F',
  },
  {
    id: 'Paytm',
    labelEn: 'Paytm',
    labelKn: 'ಪೇಟಿಎಂ',
    badgeText: 'Pt',
    badgeBg: '#E6F5FC',
    badgeFg: '#0070BA',
  },
  {
    id: 'BHIM UPI',
    labelEn: 'BHIM',
    labelKn: 'ಭೀಮ್',
    badgeText: 'BH',
    badgeBg: '#FFF1E6',
    badgeFg: '#C85012',
  },
  {
    id: 'Other UPI Apps',
    labelEn: 'Any UPI App',
    labelKn: 'ಯಾವುದೇ UPI ಆ್ಯಪ್',
    badgeText: 'UPI',
    badgeBg: '#EAF5EE',
    badgeFg: '#236B48',
  },
];

interface BasketBarAndDrawerProps {
  lang: Language;
  stores?: StoreInfo[];
  storesMap?: Record<StoreId, StoreInfo>;
  shopOwnerships?: Partial<Record<StoreId, ShopOwnershipDoc>>;
  customerLocation?: UserLocation | null;
  cartStoreId: StoreId;
  cart: CartItem[];
  catalogMap: Record<string, Product>;
  stockMatrix: StockMatrix;
  getStockQty: StockQtyResolver;
  getUnitConfigForStore: (product: Product, storeId: StoreId) => ProductUnitConfig;
  storeDistances: Record<StoreId, number>;
  hasConfirmedLocation: boolean;
  cartStoreServiceability: ShopServiceability;
  cartStoreOwnership?: ShopOwnershipDoc;
  fulfilmentMode: FulfilmentMode;
  onSelectFulfilment: (mode: FulfilmentMode) => void;
  onOpenLocationPicker: () => void;
  isDrawerOpen: boolean;
  onOpenDrawer: () => void;
  onCloseDrawer: () => void;
  onUpdateCartQty: (productId: string, deltaBaseQty: number) => void;
  onSwitchEntireBasketToShop: (targetStoreId: StoreId) => void;
  onClearCart: () => void;
  onPlaceOrder: (order: PlacedOrder) => void;
  lastOrder: PlacedOrder | null;
  onUpdateLastOrderStatus?: (
    orderId: string,
    status: OrderStatus,
    paymentStatus: PaymentStatus
  ) => void;
  onDismissLastOrder: () => void;
  user: User | null;
  customerProfile: CustomerProfile;
  onOpenCustomerOrders: () => void;
  transferredNotice?: { shopName: string; itemCount: number } | null;
  onDismissTransferredNotice?: () => void;
  onOpenMissingItemsFinder?: () => void;
}

export const BasketBarAndDrawer: React.FC<BasketBarAndDrawerProps> = ({
  lang,
  stores = STORES,
  storesMap,
  shopOwnerships,
  customerLocation,
  cartStoreId,
  cart,
  catalogMap,
  stockMatrix,
  getStockQty,
  getUnitConfigForStore,
  storeDistances,
  hasConfirmedLocation,
  cartStoreServiceability,
  cartStoreOwnership,
  fulfilmentMode,
  onSelectFulfilment,
  onOpenLocationPicker,
  isDrawerOpen,
  onOpenDrawer,
  onCloseDrawer,
  onUpdateCartQty,
  onSwitchEntireBasketToShop,
  onClearCart,
  onPlaceOrder,
  lastOrder,
  onUpdateLastOrderStatus,
  onDismissLastOrder,
  user,
  customerProfile,
  onOpenCustomerOrders,
  transferredNotice,
  onDismissTransferredNotice,
  onOpenMissingItemsFinder,
}) => {
  const [customerName, setCustomerName] = useState(
    customerProfile.name || user?.displayName || ''
  );
  const [customerPhone, setCustomerPhone] = useState(
    customerProfile.mobile || ''
  );
  const [customerAddress, setCustomerAddress] = useState(
    customerProfile.address || ''
  );

  // Instant vs Scheduled delivery / pickup slot state
  const [scheduleType, setScheduleType] = useState<ScheduleType>('instant');
  const [scheduledDate, setScheduledDate] = useState<string>('');
  const [scheduledSlot, setScheduledSlot] = useState<string>('');

  // Payment method state: UPI or Cash on Delivery (COD)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [upiChannel, setUpiChannel] = useState<UpiChannel>('Other UPI Apps');
  const [deviceInfo, setDeviceInfo] = useState<{
    isMobile: boolean;
    isAndroid: boolean;
    isIos: boolean;
  }>(() => detectMobileDevice());
  const [lastOrderQrDataUrl, setLastOrderQrDataUrl] = useState<string | null>(
    null
  );
  const [lastOrderQrLoading, setLastOrderQrLoading] = useState(false);
  const [showLastOrderQrOnMobile, setShowLastOrderQrOnMobile] = useState(false);
  const [markingPaid, setMarkingPaid] = useState(false);
  const [markingFailed, setMarkingFailed] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [returnedFromUpiApp, setReturnedFromUpiApp] = useState(false);
  const [statusCheckNote, setStatusCheckNote] = useState<string | null>(null);
  const [launchingUpiChannel, setLaunchingUpiChannel] =
    useState<UpiChannel | null>(null);
  const [markPaidError, setMarkPaidError] = useState<string | null>(null);
  const [upiLaunchNotice, setUpiLaunchNotice] = useState<string | null>(null);
  const upiLauncherCleanupRef = useRef<(() => void) | null>(null);
  const [copiedMerchantUpi, setCopiedMerchantUpi] = useState(false);
  const [copiedUtrReceipt, setCopiedUtrReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const checkoutInFlightRef = useRef(false);
  const checkoutAttemptRef = useRef<{ signature: string; attemptId: string } | null>(
    null
  );
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const syncDevice = () => setDeviceInfo(detectMobileDevice());
    syncDevice();
    window.addEventListener('resize', syncDevice);
    return () => window.removeEventListener('resize', syncDevice);
  }, []);

  useEffect(() => {
    setCustomerName(customerProfile.name || user?.displayName || '');
    setCustomerPhone(customerProfile.mobile || '');
    if (customerProfile.address) {
      setCustomerAddress(customerProfile.address);
    }
  }, [customerProfile, user]);

  const [barBounceTick, setBarBounceTick] = useState(0);
  const prevCartSigRef = useRef<string | null>(null);
  const cartQuantitySig = useMemo(
    () => cart.map((item) => `${item.productId}:${item.quantity}`).join('|'),
    [cart]
  );

  useEffect(() => {
    if (prevCartSigRef.current === null) {
      prevCartSigRef.current = cartQuantitySig;
      return;
    }
    if (prevCartSigRef.current !== cartQuantitySig) {
      prevCartSigRef.current = cartQuantitySig;
      setBarBounceTick((t) => t + 1);
    }
  }, [cartQuantitySig]);

  const [liveNow, setLiveNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const tick = () => setLiveNow(new Date());
    const timer = setInterval(tick, 15000);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const basketStore =
    storesMap?.[cartStoreId] ??
    getStoreMeta(cartStoreId, shopOwnerships);
  const resolvedOwnership = cartStoreOwnership ?? shopOwnerships?.[cartStoreId];
  const liveStatus = evaluateLiveShopStatus(
    basketStore,
    resolvedOwnership,
    liveNow
  );
  const scheduleDates = useMemo(
    () => getAvailableScheduleDates(5, liveNow),
    [liveNow]
  );
  useEffect(() => {
    if (scheduleType !== 'scheduled') return;
    if (!scheduledDate || !scheduleDates.some((d) => d.dateStr === scheduledDate)) {
      setScheduledDate(scheduleDates[0]?.dateStr ?? '');
    }
  }, [scheduleType, scheduledDate, scheduleDates]);

  const availableSlots = useMemo(
    () =>
      scheduledDate
        ? getAvailableTimeSlotsForDate(
            scheduledDate,
            liveStatus.openingTime,
            liveStatus.closingTime,
            liveNow
          )
        : [],
    [scheduledDate, liveStatus.openingTime, liveStatus.closingTime, liveNow]
  );

  useEffect(() => {
    if (scheduleType !== 'scheduled') return;
    if (availableSlots.length === 0) {
      if (scheduledSlot) setScheduledSlot('');
      return;
    }
    if (!availableSlots.some((s) => s.label === scheduledSlot)) {
      setScheduledSlot(availableSlots[0].label);
    }
  }, [scheduleType, availableSlots, scheduledSlot]);

  const isOutsideDeliveryArea =
    hasConfirmedLocation &&
    cartStoreServiceability.isDeliveryAvailable === false;
  const effectiveFulfilmentMode: FulfilmentMode =
    !hasConfirmedLocation || isOutsideDeliveryArea
      ? 'self-pickup'
      : fulfilmentMode;

  const summary = useMemo(() => {
    let subtotal = 0;

    const validItems = cart.filter((entry) => {
      const prod = catalogMap[entry.productId];
      return (
        Boolean(prod) &&
        entry.quantity > 0 &&
        !prod.priceUnavailable &&
        prod.price > 0
      );
    });

    const requestedQuantities: Record<string, number> = {};
    for (const entry of validItems) {
      const product = catalogMap[entry.productId];
      const unitCfg = getUnitConfigForStore(product, cartStoreId);
      subtotal += computeLinePrice(entry.quantity, product.price, unitCfg);
      requestedQuantities[entry.productId] = entry.quantity;
    }

    subtotal = Math.round(subtotal * 100) / 100;
    const totalCount = validItems.length;

    const discount =
      subtotal >= basketStore.discountThreshold
        ? basketStore.discountAmount
        : 0;
    const remainingForDiscount = Math.max(
      0,
      Math.round((basketStore.discountThreshold - subtotal) * 100) / 100
    );
    const discountProgress = Math.min(
      100,
      Math.round((subtotal / basketStore.discountThreshold) * 100)
    );

    const activeFulfilment =
      FULFILMENT_OPTIONS.find((f) => f.id === effectiveFulfilmentMode) ??
      FULFILMENT_OPTIONS[0];
    const deliveryFee = totalCount > 0 ? activeFulfilment.fee : 0;
    const taxAmount = 0; // Kirana shelf prices are MRP / GST-inclusive
    const grandTotal =
      Math.round(
        Math.max(0, subtotal - discount + deliveryFee + taxAmount) * 100
      ) / 100;

    // Prevent ordering unavailable items or quantities exceeding live shop base-unit stock
    const insufficientItems = validItems.filter((c) => {
      const available = Boolean(stockMatrix[c.productId]?.[cartStoreId]);
      const availQty = getStockQty(c.productId, cartStoreId);
      return !available || availQty < c.quantity;
    });

    // KiranaSetu Rule: Recommend another nearby OPEN shop ONLY if that single shop can fulfil 100% of items & quantities
    const completeAlternativeShops =
      insufficientItems.length > 0
        ? findCompleteFulfilmentShops(
            validItems.map((c) => c.productId),
            cartStoreId,
            stockMatrix,
            storeDistances,
            requestedQuantities,
            getStockQty,
            stores
          ).filter((alt) =>
            evaluateLiveShopStatus(
              alt,
              shopOwnerships?.[alt.id],
              liveNow
            ).isOpen
          )
        : [];

    return {
      validItems,
      totalCount,
      subtotal,
      discount,
      remainingForDiscount,
      discountProgress,
      deliveryFee,
      taxAmount,
      grandTotal,
      insufficientItems,
      completeAlternativeShops,
    };
  }, [
    cart,
    cartStoreId,
    catalogMap,
    basketStore,
    effectiveFulfilmentMode,
    stockMatrix,
    getStockQty,
    getUnitConfigForStore,
    storeDistances,
    stores,
    shopOwnerships,
    liveNow,
  ]);

  const bestCompleteAltShop = summary.completeAlternativeShops[0] ?? null;

  // Stable unique order reference per active basket so QR `tr`/`tn` matches the submitted order exactly
  const basketFingerprint = useMemo(
    () =>
      `${cartStoreId}|${effectiveFulfilmentMode}|${summary.grandTotal}|${cartQuantitySig}`,
    [cartStoreId, effectiveFulfilmentMode, summary.grandTotal, cartQuantitySig]
  );

  const [draftOrderRef, setDraftOrderRef] = useState<string>(() =>
    generateUniqueOrderNumber()
  );
  const lastFingerprintRef = useRef<string>(basketFingerprint);

  useEffect(() => {
    if (lastFingerprintRef.current !== basketFingerprint) {
      lastFingerprintRef.current = basketFingerprint;
      setDraftOrderRef(generateUniqueOrderNumber());
    }
  }, [basketFingerprint]);

  // Configurable Merchant UPI details strictly from Firestore /shops/{shopId} (never hardcoded)
  const merchantUpiId = (resolvedOwnership?.merchantUpiId ?? '').trim();
  const hasMerchantUpi = isValidMerchantUpiId(merchantUpiId);
  const hasInvalidMerchantUpi = Boolean(merchantUpiId) && !hasMerchantUpi;
  const merchantDisplayName =
    (resolvedOwnership?.merchantUpiName ?? '').trim() || basketStore.nameEn;

  const isLastOrderConfirmedPaid =
    lastOrder?.paymentStatus === 'confirmed' ||
    lastOrder?.paymentStatus === 'Payment Verified' ||
    lastOrder?.paymentStatus === 'Paid' ||
    lastOrder?.paymentStatus === 'Successful' ||
    lastOrder?.status === 'Order Confirmed' ||
    lastOrder?.status === 'Payment Verified';

  const isLastOrderUnverifiedClaim =
    lastOrder?.paymentMethod === 'UPI' &&
    !isLastOrderConfirmedPaid &&
    (lastOrder.paymentStatus === 'paid_by_customer' ||
      lastOrder.paymentStatus === 'Paid - awaiting shop confirmation' ||
      lastOrder.paymentStatus === 'Awaiting Verification' ||
      lastOrder.status === 'Awaiting Payment Verification' ||
      lastOrder.status === 'Paid - awaiting shop confirmation');

  const isLastOrderPendingOrFailedUpi =
    lastOrder?.paymentMethod === 'UPI' &&
    !isLastOrderConfirmedPaid &&
    !isLastOrderUnverifiedClaim &&
    lastOrder.status !== 'Cancelled' &&
    lastOrder.status !== 'Payment Rejected' &&
    (lastOrder.status === 'Pending payment' ||
      lastOrder.status === 'Payment Failed' ||
      lastOrder.paymentStatus === 'pending' ||
      lastOrder.paymentStatus === 'failed');

  const isLastOrderCancelledOrRejected =
    lastOrder?.status === 'Cancelled' ||
    lastOrder?.status === 'Payment Rejected' ||
    lastOrder?.paymentStatus === 'Cancelled' ||
    lastOrder?.paymentStatus === 'Payment Rejected';

  const shouldRenderLastOrderQr =
    isDrawerOpen &&
    Boolean(lastOrder?.upiUri) &&
    isLastOrderPendingOrFailedUpi &&
    (!deviceInfo.isMobile || showLastOrderQrOnMobile);

  useEffect(() => {
    const uri = lastOrder?.upiUri;
    if (!shouldRenderLastOrderQr || !uri) {
      setLastOrderQrDataUrl(null);
      setLastOrderQrLoading(false);
      return;
    }
    let cancelled = false;
    setLastOrderQrDataUrl(null);
    setLastOrderQrLoading(true);
    generateUpiQrDataUrl(uri)
      .then((dataUrl) => {
        if (!cancelled) setLastOrderQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setLastOrderQrDataUrl(null);
      })
      .finally(() => {
        if (!cancelled) setLastOrderQrLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shouldRenderLastOrderQr, lastOrder?.upiUri]);

  useEffect(() => {
    setShowLastOrderQrOnMobile(false);
    setMarkPaidError(null);
    setUpiLaunchNotice(null);
    setReturnedFromUpiApp(false);
    setStatusCheckNote(null);
    if (upiLauncherCleanupRef.current) {
      upiLauncherCleanupRef.current();
      upiLauncherCleanupRef.current = null;
    }
  }, [lastOrder?.id]);

  useEffect(() => {
    return () => {
      if (upiLauncherCleanupRef.current) {
        upiLauncherCleanupRef.current();
        upiLauncherCleanupRef.current = null;
      }
    };
  }, []);

  const activeCheckoutSignature = useMemo(() => {
    const itemsSig = summary.validItems
      .slice()
      .sort((a, b) => a.productId.localeCompare(b.productId))
      .map((i) => `${i.productId}:${i.quantity}`)
      .join(',');
    return [
      cartStoreId,
      effectiveFulfilmentMode,
      scheduleType,
      scheduleType === 'scheduled' ? scheduledDate : '',
      scheduleType === 'scheduled' ? scheduledSlot : '',
      summary.grandTotal.toFixed(2),
      itemsSig,
    ].join('|');
  }, [
    cartStoreId,
    effectiveFulfilmentMode,
    scheduleType,
    scheduledDate,
    scheduledSlot,
    summary.grandTotal,
    summary.validItems,
  ]);

  useEffect(() => {
    if (cart.length === 0 && !checkoutInFlightRef.current) {
      checkoutAttemptRef.current = null;
    }
  }, [cart.length]);

  const getOrCreateCheckoutAttemptId = (): string => {
    if (checkoutAttemptRef.current?.signature === activeCheckoutSignature) {
      return checkoutAttemptRef.current.attemptId;
    }
    const attemptId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    checkoutAttemptRef.current = {
      signature: activeCheckoutSignature,
      attemptId,
    };
    return attemptId;
  };

  const checkOrderPaymentStatus = async (orderId: string) => {
    if (!orderId || checkingStatus) return;
    setCheckingStatus(true);
    setMarkPaidError(null);
    try {
      const latest = await fetchLatestOrderStatusFromServer(orderId);
      if (!latest) {
        setStatusCheckNote('Order record not found on server.');
        return;
      }
      onUpdateLastOrderStatus?.(orderId, latest.status, latest.paymentStatus);
      const shopLabel =
        (lastOrder &&
          (storesMap?.[lastOrder.storeId]?.nameEn ??
            getStoreMeta(lastOrder.storeId, shopOwnerships).nameEn)) ||
        'the shop';
      const isVerified =
        latest.paymentStatus === 'confirmed' ||
        latest.paymentStatus === 'Payment Verified' ||
        latest.paymentStatus === 'Paid' ||
        latest.paymentStatus === 'Successful' ||
        latest.status === 'Order Confirmed' ||
        latest.status === 'Payment Verified';
      if (isVerified) {
        setStatusCheckNote(
          `Verified! ${shopLabel} confirmed receipt of your UPI payment.`
        );
      } else if (
        latest.status === 'Payment Rejected' ||
        latest.paymentStatus === 'Payment Rejected'
      ) {
        setStatusCheckNote(
          latest.verificationNote ||
            `${shopLabel} could not verify payment receipt.`
        );
      } else if (
        latest.status === 'Payment Failed' ||
        latest.paymentStatus === 'failed'
      ) {
        setStatusCheckNote(
          'Payment is marked failed / cancelled. Tap any UPI app below to retry.'
        );
      } else if (
        latest.paymentStatus === 'paid_by_customer' ||
        latest.status === 'Awaiting Payment Verification' ||
        latest.paymentStatus === 'Awaiting Verification' ||
        latest.status === 'Paid - awaiting shop confirmation'
      ) {
        setStatusCheckNote(
          `Awaiting shop verification — not marked Paid yet until ${shopLabel} confirms receipt in their UPI app.`
        );
      } else {
        setStatusCheckNote(
          `Status: Pending payment. Complete payment in your UPI app, then tap "I completed payment" or "Check Payment Status".`
        );
      }
    } catch (err) {
      setMarkPaidError(
        formatFirestoreErrorForUi(
          err,
          'Could not check payment status right now. Please try again.'
        )
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  const launchUpiAppOnUserTap = (
    channel: UpiChannel,
    baseUpiUri: string,
    options?: { skipNavigation?: boolean; orderId?: string }
  ) => {
    setUpiLaunchNotice(null);
    setMarkPaidError(null);
    if (upiLauncherCleanupRef.current) {
      upiLauncherCleanupRef.current();
      upiLauncherCleanupRef.current = null;
    }

    const appLabel =
      UPI_APP_OPTIONS.find((o) => o.id === channel)?.labelEn ?? channel;
    const targetOrderId = options?.orderId ?? lastOrder?.id;

    const { cleanup } = launchUpiDeepLinkWithDetection({
      channel,
      baseUpiUri,
      skipNavigation: options?.skipNavigation,
      onAppOpened: () => {
        setUpiLaunchNotice(null);
      },
      onReturnFromApp: () => {
        setReturnedFromUpiApp(true);
        if (targetOrderId) {
          void checkOrderPaymentStatus(targetOrderId);
        }
      },
      onAppNotOpened: () => {
        setUpiLaunchNotice(
          deviceInfo.isMobile
            ? `${appLabel} did not open on this device. It may not be installed—tap "Any UPI App" below to open your phone's UPI chooser or scan the QR code.`
            : 'Opening UPI apps from a desktop browser requires a UPI app handler. Please scan the QR code above with any UPI app on your phone.'
        );
      },
    });
    upiLauncherCleanupRef.current = cleanup;
  };

  const handleCopyUpiText = (value: string) => {
    if (!value || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopiedMerchantUpi(true);
        setTimeout(() => setCopiedMerchantUpi(false), 1800);
      })
      .catch(() => {});
  };

  const handleMarkOrderPaid = async () => {
    if (!lastOrder?.id || markingPaid || markingFailed || cancellingOrder) {
      return;
    }
    setMarkPaidError(null);
    setMarkingPaid(true);
    try {
      await markUpiOrderAsPaid(lastOrder.id);
      onUpdateLastOrderStatus?.(
        lastOrder.id,
        'Awaiting Payment Verification',
        'paid_by_customer'
      );
      setStatusCheckNote(
        'Verification request sent. Your order stays unconfirmed until the shop owner verifies payment receipt.'
      );
    } catch (err) {
      setMarkPaidError(
        formatFirestoreErrorForUi(
          err,
          'Could not update order status. Please try again.'
        )
      );
    } finally {
      setMarkingPaid(false);
    }
  };

  const handleMarkOrderPaymentFailed = async () => {
    if (!lastOrder?.id || markingPaid || markingFailed || cancellingOrder) {
      return;
    }
    setMarkPaidError(null);
    setMarkingFailed(true);
    try {
      await markUpiOrderPaymentFailed(lastOrder.id);
      onUpdateLastOrderStatus?.(lastOrder.id, 'Payment Failed', 'failed');
    } catch (err) {
      setMarkPaidError(
        formatFirestoreErrorForUi(
          err,
          'Could not update payment status. Please try again.'
        )
      );
    } finally {
      setMarkingFailed(false);
    }
  };

  const handleCancelUnpaidOrder = async () => {
    if (!lastOrder?.id || markingPaid || markingFailed || cancellingOrder) {
      return;
    }
    setMarkPaidError(null);
    setCancellingOrder(true);
    try {
      await cancelPendingUpiOrder(lastOrder.id);
      checkoutAttemptRef.current = null;
      onUpdateLastOrderStatus?.(lastOrder.id, 'Cancelled', 'Cancelled');
    } catch (err) {
      setMarkPaidError(
        formatFirestoreErrorForUi(
          err,
          'Could not cancel order. Please try again.'
        )
      );
    } finally {
      setCancellingOrder(false);
    }
  };

  const handleRetryWithUpiApp = async (
    channel: UpiChannel,
    skipNavigation = false
  ) => {
    if (!lastOrder?.id || !lastOrder.upiUri) return;
    setUpiChannel(channel);
    setReturnedFromUpiApp(false);
    setStatusCheckNote(null);
    if (
      lastOrder.status === 'Payment Failed' ||
      lastOrder.paymentStatus === 'failed'
    ) {
      try {
        await retryPendingUpiOrder(lastOrder.id);
        onUpdateLastOrderStatus?.(lastOrder.id, 'Pending payment', 'pending');
      } catch (err) {
        setMarkPaidError(
          formatFirestoreErrorForUi(
            err,
            'Could not reset order to pending. Please try again.'
          )
        );
      }
    }
    launchUpiAppOnUserTap(channel, lastOrder.upiUri, {
      skipNavigation,
      orderId: lastOrder.id,
    });
  };

  const buildOrderItems = (): KiranaOrderItem[] =>
    summary.validItems.map((entry) => {
      const product = catalogMap[entry.productId];
      const unitCfg = getUnitConfigForStore(product, cartStoreId);
      const lineTotal = computeLinePrice(entry.quantity, product.price, unitCfg);
      return {
        productId: product.id,
        nameEn: product.nameEn,
        nameKn: product.nameKn,
        unitEn: product.unitEn,
        image: product.image,
        quantity: entry.quantity,
        baseUnit: unitCfg.baseUnit,
        quantityLabel: formatBaseQty(entry.quantity, unitCfg, 'en'),
        unitPrice: product.price,
        priceUnitBaseQty: unitCfg.priceUnitBaseQty,
        lineTotal,
      };
    });

  const executeCheckout = async (
    chosenMethod: PaymentMethod,
    chosenUpiChannel: UpiChannel
  ) => {
    if (submitting || checkoutInFlightRef.current) return;

    const latestStatus = evaluateLiveShopStatus(
      basketStore,
      resolvedOwnership,
      new Date()
    );
    if (!latestStatus.isOpen) {
      setFormError(
        lang === 'kn'
          ? `${basketStore.nameKn} ಪ್ರಸ್ತುತ ಮುಚ್ಚಲಾಗಿದೆ (Shop Closed). ಅಂಗಡಿ ತೆರೆದ ನಂತರವೇ ಆರ್ಡರ್ ಮಾಡಬಹುದು.`
          : `${basketStore.nameEn} is currently closed (Shop Closed). Orders cannot be placed until the shop reopens.`
      );
      return;
    }

    if (summary.validItems.length === 0 || summary.subtotal <= 0) {
      setFormError(
        lang === 'kn'
          ? 'ಚೆಕ್‌ಔಟ್ ಮಾಡಲು ಬೆಲೆ ನಿಗದಿಯಾದ ವಸ್ತುಗಳನ್ನು ಬುಟ್ಟಿಗೆ ಸೇರಿಸಿ.'
          : 'Please add priced items to your basket before placing an order.'
      );
      return;
    }

    if (summary.insufficientItems.length > 0) {
      setFormError(
        lang === 'kn'
          ? 'ಲಭ್ಯವಿರುವ ಸ್ಟಾಕ್‌ಗಿಂತ ಹೆಚ್ಚಿನ ಪ್ರಮಾಣ ಅಥವಾ ಸ್ಟಾಕ್ ಇಲ್ಲದ ವಸ್ತುಗಳಿವೆ. ದಯವಿಟ್ಟು ಸರಿಪಡಿಸಿ ಅಥವಾ ಸಂಪೂರ್ಣ ಬುಟ್ಟಿಯನ್ನು ಪೂರೈಸುವ ಅಂಗಡಿಗೆ ಬದಲಿಸಿ.'
          : 'Some items exceed available stock or are out of stock. Please adjust quantities or switch your entire basket to a shop with full stock.'
      );
      return;
    }

    if (fulfilmentMode === 'shop-delivery' && isOutsideDeliveryArea) {
      setFormError(
        lang === 'kn'
          ? `ವಿತರಣಾ ವ್ಯಾಪ್ತಿಯ ಹೊರಗೆ: ${basketStore.nameKn} ಗರಿಷ್ಠ ${cartStoreServiceability.maxDeliveryRadiusKm} km ವರೆಗೆ ಮಾತ್ರ ವಿತರಿಸುತ್ತದೆ. ದಯವಿಟ್ಟು ಸ್ವಯಂ ಪಿಕಪ್ ಆಯ್ಕೆಮಾಡಿ ಅಥವಾ ವಿಳಾಸ ಬದಲಿಸಿ.`
          : `Outside Delivery Area: ${basketStore.nameEn} delivers within ${cartStoreServiceability.maxDeliveryRadiusKm} km (your location is ${cartStoreServiceability.distanceKm} km away). Please select Self Pickup or update your location.`
      );
      return;
    }

    if (fulfilmentMode === 'shop-delivery' && !hasConfirmedLocation) {
      setFormError(
        lang === 'kn'
          ? 'ಅಂಗಡಿ ವಿತರಣೆಗಾಗಿ ದಯವಿಟ್ಟು ಮೊದಲು ನಿಮ್ಮ GPS ಸ್ಥಳ ಅಥವಾ ಉಳಿಸಿದ ವಿಳಾಸವನ್ನು ದೃಢೀಕರಿಸಿ, ಅಥವಾ ಸ್ವಯಂ ಪಿಕಪ್ ಆಯ್ಕೆಮಾಡಿ.'
          : 'Please confirm your GPS location or saved address to verify Shop Delivery eligibility, or choose Self Pickup.'
      );
      return;
    }

    if (!customerName.trim() || !customerPhone.trim()) {
      setFormError(
        lang === 'kn'
          ? 'ದಯವಿಟ್ಟು ನಿಮ್ಮ ಹೆಸರು ಮತ್ತು ಫೋನ್ ಸಂಖ್ಯೆ ನಮೂದಿಸಿ.'
          : 'Please enter your name and mobile number.'
      );
      return;
    }

    if (customerPhone.trim().length < 6) {
      setFormError(
        lang === 'kn'
          ? 'ದಯವಿಟ್ಟು ಕನಿಷ್ಠ 6 ಅಂಕಿಗಳ ಮಾನ್ಯ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನಮೂದಿಸಿ.'
          : 'Please enter a valid mobile number (at least 6 digits).'
      );
      return;
    }

    if (effectiveFulfilmentMode !== 'self-pickup' && customerAddress.trim().length < 3) {
      setFormError(
        lang === 'kn'
          ? 'ವಿತರಣೆಗಾಗಿ ದಯವಿಟ್ಟು ಸಂಪೂರ್ಣ ವಿಳಾಸ ನಮೂದಿಸಿ.'
          : 'Please enter your delivery address.'
      );
      return;
    }

    if (scheduleType === 'scheduled') {
      if (
        !scheduledDate ||
        !scheduledSlot ||
        !isValidShopSlot(
          scheduledDate,
          scheduledSlot,
          latestStatus.openingTime,
          latestStatus.closingTime,
          new Date()
        )
      ) {
        setFormError(
          lang === 'kn'
            ? 'ದಯವಿಟ್ಟು ಅಂಗಡಿ ಸಮಯದೊಳಗಿನ ಮಾನ್ಯ ದಿನಾಂಕ ಮತ್ತು ಸಮಯದ ಸ್ಲಾಟ್ ಆಯ್ಕೆಮಾಡಿ.'
            : 'Please select a valid future date and time slot within shop operating hours.'
        );
        return;
      }
    }

    if (!user) {
      setFormError(
        lang === 'kn'
          ? 'ಆರ್ಡರ್ ದೃಢೀಕರಿಸಲು ದಯವಿಟ್ಟು ನಿಮ್ಮ ಖಾತೆಗೆ ಸೈನ್ ಇನ್ ಮಾಡಿ.'
          : 'Please sign in with your account to confirm and track your order.'
      );
      return;
    }

    if (chosenMethod === 'UPI' && !hasMerchantUpi) {
      setFormError(
        hasInvalidMerchantUpi
          ? 'Invalid UPI ID (VPA) configured for this shop. Please use Cash on Delivery.'
          : 'This shop has not set up UPI yet'
      );
      return;
    }

    if (
      chosenMethod === 'UPI' &&
      (!Number.isFinite(summary.grandTotal) || summary.grandTotal <= 0)
    ) {
      setFormError('Order total must be greater than ₹0.00 to pay with UPI.');
      return;
    }

    setFormError(null);
    checkoutInFlightRef.current = true;
    setSubmitting(true);
    if (chosenMethod === 'UPI') {
      setLaunchingUpiChannel(chosenUpiChannel);
    }

    try {
      const checkoutAttemptId = getOrCreateCheckoutAttemptId();
      const orderItems = buildOrderItems();
      const resolvedAddress =
        effectiveFulfilmentMode === 'self-pickup'
          ? 'Self Pickup at Shop Counter'
          : customerAddress.trim();
      const resolvedEmail = user.email || customerProfile.email || undefined;
      const placedAt = new Date().toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short',
      });

      // ── Option 2: Cash on Delivery (Immediate Confirmation + Atomic Stock Deduction) ──
      if (chosenMethod === 'COD' || chosenMethod === 'Cash on Delivery') {
        const placed = await placeTrackedOrder({
          storeId: cartStoreId,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: resolvedEmail,
          customerAddress: resolvedAddress,
          fulfilmentMode: effectiveFulfilmentMode,
          scheduleType,
          scheduledDate: scheduleType === 'scheduled' ? scheduledDate : undefined,
          scheduledSlot: scheduleType === 'scheduled' ? scheduledSlot : undefined,
          customerLat: customerLocation?.lat,
          customerLng: customerLocation?.lng,
          paymentMethod: 'COD',
          items: orderItems,
          subtotal: summary.subtotal,
          discount: summary.discount,
          deliveryFee: summary.deliveryFee,
          grandTotal: summary.grandTotal,
          checkoutAttemptId,
        });

        checkoutAttemptRef.current = null;
        setDraftOrderRef(generateUniqueOrderNumber());
        onPlaceOrder({
          id: placed.orderId,
          orderNumber: placed.orderNumber,
          placedAt,
          fulfilmentMode: effectiveFulfilmentMode,
          scheduleType,
          scheduledDate: scheduleType === 'scheduled' ? scheduledDate : undefined,
          scheduledSlot: scheduleType === 'scheduled' ? scheduledSlot : undefined,
          paymentMethod: 'COD',
          paymentStatus: 'Pending',
          status: 'Order Confirmed',
          storeId: cartStoreId,
          totalItems: summary.totalCount,
          subtotal: summary.subtotal,
          discount: summary.discount,
          deliveryFee: summary.deliveryFee,
          grandTotal: summary.grandTotal,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: resolvedEmail,
          customerAddress: resolvedAddress,
        });
        return;
      }

      // ── Option 1: Pay with UPI (Create Pending payment order first, then launch UPI app / QR) ──
      const placedPending = await createPendingUpiOrder({
        orderNumber: draftOrderRef,
        storeId: cartStoreId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: resolvedEmail,
        customerAddress: resolvedAddress,
        fulfilmentMode: effectiveFulfilmentMode,
        scheduleType,
        scheduledDate: scheduleType === 'scheduled' ? scheduledDate : undefined,
        scheduledSlot: scheduleType === 'scheduled' ? scheduledSlot : undefined,
        customerLat: customerLocation?.lat,
        customerLng: customerLocation?.lng,
        paymentChannel: chosenUpiChannel,
        merchantUpiId,
        items: orderItems,
        subtotal: summary.subtotal,
        discount: summary.discount,
        deliveryFee: summary.deliveryFee,
        grandTotal: summary.grandTotal,
        checkoutAttemptId,
      });

      const exactUpiUri = buildUpiPaymentUri({
        merchantUpiId,
        merchantName: merchantDisplayName,
        amount: summary.grandTotal,
        orderRef: placedPending.orderId,
        note: `Order ${placedPending.orderNumber} - ${merchantDisplayName}`,
      });

      checkoutAttemptRef.current = null;
      setDraftOrderRef(generateUniqueOrderNumber());

      onPlaceOrder({
        id: placedPending.orderId,
        orderNumber: placedPending.orderNumber,
        placedAt,
        fulfilmentMode: effectiveFulfilmentMode,
        scheduleType,
        scheduledDate: scheduleType === 'scheduled' ? scheduledDate : undefined,
        scheduledSlot: scheduleType === 'scheduled' ? scheduledSlot : undefined,
        paymentMethod: 'UPI',
        paymentChannel: chosenUpiChannel,
        paymentStatus: 'pending',
        merchantUpiId,
        upiUri: exactUpiUri,
        status: 'Pending payment',
        storeId: cartStoreId,
        totalItems: summary.totalCount,
        subtotal: summary.subtotal,
        discount: summary.discount,
        deliveryFee: summary.deliveryFee,
        grandTotal: summary.grandTotal,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: resolvedEmail,
        customerAddress: resolvedAddress,
      });

      // On mobile: directly launch the selected UPI app (or app chooser) and listen for return
      if (deviceInfo.isMobile) {
        launchUpiAppOnUserTap(chosenUpiChannel, exactUpiUri, {
          orderId: placedPending.orderId,
        });
      }
    } catch (err) {
      setFormError(
        formatFirestoreErrorForUi(
          err,
          'Could not complete your order. Please check your details and try again.'
        )
      );
    } finally {
      checkoutInFlightRef.current = false;
      setSubmitting(false);
      setLaunchingUpiChannel(null);
    }
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeCheckout(paymentMethod, upiChannel);
  };

  const isCodSelected =
    paymentMethod === 'COD' || paymentMethod === 'Cash on Delivery';

  return (
    <>
      {/* Floating Light Bottom Basket Bar (Exact Preserved Design) */}
      {summary.totalCount > 0 && !isDrawerOpen && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 px-4">
          <div className="pointer-events-auto mx-auto flex max-w-3xl flex-col gap-2.5 rounded-2xl border border-[#E4DEC9] bg-white/96 p-3.5 shadow-[0_14px_38px_-12px_rgba(31,36,31,0.18)] backdrop-blur-md sm:flex-row sm:items-center sm:justify-between">
            {/* Left: Count + Subtotal + Progress */}
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
                style={{
                  backgroundColor: basketStore.washHex,
                  borderColor: basketStore.borderHex,
                  color: basketStore.accentHex,
                }}
              >
                <ShoppingBasket
                  key={barBounceTick}
                  className={`h-5 w-5 ${
                    barBounceTick > 0 ? 'animate-basket-badge-bounce' : ''
                  }`}
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                  <span className="font-semibold text-[#1F241F] tabular-nums">
                    {summary.totalCount}{' '}
                    {lang === 'kn'
                      ? 'ವಸ್ತುಗಳು'
                      : summary.totalCount === 1
                        ? 'item'
                        : 'items'}
                  </span>
                  <span className="text-[#C8C2B5]">•</span>
                  <span className="font-bold text-[#1F241F] tabular-nums">
                    ₹
                    {Math.round((summary.subtotal - summary.discount) * 100) /
                      100}
                  </span>
                  <span
                    className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: basketStore.washHex,
                      color: basketStore.accentHex,
                    }}
                  >
                    {lang === 'kn' ? basketStore.nameKn : basketStore.nameEn}
                  </span>
                  {!liveStatus.isOpen && (
                    <span className="rounded-md bg-[#FDF0EB] px-1.5 py-0.5 text-[10.5px] font-bold text-[#B84A27]">
                      {lang === 'kn' ? 'ಅಂಗಡಿ ಮುಚ್ಚಿದೆ' : 'Shop Closed'}
                    </span>
                  )}
                  {summary.discount > 0 && (
                    <span className="rounded-md bg-[#EAF5EE] px-1.5 py-0.5 text-[11px] font-semibold text-[#236B48] tabular-nums">
                      {lang === 'kn'
                        ? `₹${summary.discount} ಉಳಿತಾಯ`
                        : `Saved ₹${summary.discount}`}
                    </span>
                  )}
                </div>

                {/* Slim Discount Progress Bar */}
                <div className="mt-1.5 flex items-center gap-2.5">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#EFEAE0]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${summary.discountProgress}%`,
                        backgroundColor: basketStore.accentHex,
                      }}
                    />
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-[#646962] tabular-nums">
                    {summary.remainingForDiscount === 0 && summary.subtotal > 0
                      ? lang === 'kn'
                        ? `₹${basketStore.discountAmount} ರಿಯಾಯಿತಿ ಅನ್ವಯ!`
                        : `₹${basketStore.discountAmount} off unlocked`
                      : lang === 'kn'
                        ? `₹${summary.remainingForDiscount} ಬಾಕಿ`
                        : `₹${summary.remainingForDiscount} to ₹${basketStore.discountAmount} off`}
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Open Basket Drawer CTA */}
            <button
              type="button"
              onClick={onOpenDrawer}
              className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-95 whitespace-nowrap shrink-0 cursor-pointer"
              style={{ backgroundColor: basketStore.accentHex }}
            >
              <span>{lang === 'kn' ? 'ಬುಟ್ಟಿ ತೆರೆಯಿರಿ' : 'Review Basket'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Slide-Over Basket Drawer */}
      {isDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#1F241F]/25 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Grocery Basket Drawer"
          onClick={onCloseDrawer}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col border-l border-[#ECE7DC] bg-[#FCFBF7] shadow-[-16px_0_40px_-16px_rgba(31,36,31,0.2)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-[#ECE7DC] bg-white px-5 py-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F241F]">
                  {lang === 'kn' ? 'ನಿಮ್ಮ ದಿನಸಿ ಬುಟ್ಟಿ' : 'Your Kirana Basket'}
                </h2>
                <p className="text-xs text-[#646962] tabular-nums">
                  {summary.totalCount > 0
                    ? `${lang === 'kn' ? basketStore.nameKn : basketStore.nameEn} • ${summary.totalCount} ${
                        lang === 'kn'
                          ? 'ವಸ್ತುಗಳು'
                          : summary.totalCount === 1
                            ? 'item'
                            : 'items'
                      }`
                    : lang === 'kn'
                      ? 'ಬುಟ್ಟಿ ಖಾಲಿಯಾಗಿದೆ'
                      : 'Basket is empty'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {summary.totalCount > 0 && !lastOrder && (
                  <button
                    type="button"
                    onClick={onClearCart}
                    title="Clear basket"
                    className="rounded-full p-2 text-[#7A7E77] transition-colors hover:bg-[#F8F5EE] hover:text-[#B84A27] cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onCloseDrawer}
                  aria-label="Close basket drawer"
                  className="rounded-full border border-[#ECE7DC] bg-[#FCFBF7] p-2 text-[#4E534D] hover:bg-[#F8F5EE] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Drawer Scrollable Content */}
            <div className="flex-1 overflow-y-auto px-5 py-4 soft-scroll">
              {lastOrder ? (
                /* Order Receipt / Pending UPI Payment Card */
                <div
                  className={`rounded-2xl border bg-white p-5 ${
                    lastOrder.status === 'Payment Failed' ||
                    lastOrder.paymentStatus === 'failed' ||
                    isLastOrderCancelledOrRejected
                      ? 'border-[#F2D4C8]'
                      : isLastOrderPendingOrFailedUpi || isLastOrderUnverifiedClaim
                        ? 'border-[#EED9B7]'
                        : 'border-[#CEE6D7]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                        lastOrder.status === 'Payment Failed' ||
                        lastOrder.paymentStatus === 'failed' ||
                        isLastOrderCancelledOrRejected
                          ? 'bg-[#FDF0EB] text-[#B84A27]'
                          : isLastOrderPendingOrFailedUpi || isLastOrderUnverifiedClaim
                            ? 'bg-[#FEF5E2] text-[#A4680D]'
                            : 'bg-[#EAF5EE] text-[#236B48]'
                      }`}
                    >
                      {lastOrder.status === 'Payment Failed' ||
                      lastOrder.paymentStatus === 'failed' ||
                      isLastOrderCancelledOrRejected ? (
                        <AlertTriangle className="h-6 w-6" />
                      ) : isLastOrderPendingOrFailedUpi || isLastOrderUnverifiedClaim ? (
                        <Clock className="h-6 w-6" />
                      ) : (
                        <CheckCircle2 className="h-6 w-6" />
                      )}
                    </span>
                    <div>
                      <p
                        className={`text-xs font-semibold uppercase tracking-wider ${
                          lastOrder.status === 'Payment Failed' ||
                          lastOrder.paymentStatus === 'failed' ||
                          isLastOrderCancelledOrRejected
                            ? 'text-[#B84A27]'
                            : isLastOrderPendingOrFailedUpi || isLastOrderUnverifiedClaim
                              ? 'text-[#A4680D]'
                              : 'text-[#236B48]'
                        }`}
                      >
                        {lastOrder.status === 'Cancelled' ||
                        lastOrder.paymentStatus === 'Cancelled'
                          ? 'Order Cancelled'
                          : lastOrder.status === 'Payment Rejected' ||
                              lastOrder.paymentStatus === 'Payment Rejected'
                            ? 'Payment Rejected by Shop'
                            : lastOrder.status === 'Payment Failed' ||
                                lastOrder.paymentStatus === 'failed'
                              ? 'Payment failed / cancelled — try again'
                              : isLastOrderConfirmedPaid
                                ? lastOrder.paymentMethod === 'UPI'
                                  ? 'Payment Verified • Order Confirmed'
                                  : lang === 'kn'
                                    ? 'ಆರ್ಡರ್ ದೃಢಪಟ್ಟಿದೆ • ನಗದು (COD)'
                                    : 'Order Confirmed • Cash on Delivery'
                                : isLastOrderUnverifiedClaim
                                  ? lang === 'kn'
                                    ? 'ಪಾವತಿ ಪರಿಶೀಲನೆ ಬಾಕಿಯಿದೆ'
                                    : 'Awaiting Shop Verification'
                                  : lang === 'kn'
                                    ? 'UPI ಪಾವತಿ ಬಾಕಿಯಿದೆ'
                                    : 'Pending payment'}
                      </p>
                      <h3 className="font-display text-lg font-semibold text-[#1F241F] tabular-nums">
                        {lastOrder.orderNumber}
                      </h3>
                      <p className="text-[11px] text-[#5F645E]">
                        {lastOrder.placedAt}
                      </p>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-[#585D57]">
                    {(() => {
                      const receiptStore =
                        storesMap?.[lastOrder.storeId] ??
                        getStoreMeta(lastOrder.storeId, shopOwnerships);
                      if (
                        lastOrder.status === 'Cancelled' ||
                        lastOrder.paymentStatus === 'Cancelled'
                      ) {
                        return `This unpaid order with ${receiptStore.nameEn} was cancelled. No payment was charged and no stock was deducted.`;
                      }
                      if (
                        lastOrder.status === 'Payment Rejected' ||
                        lastOrder.paymentStatus === 'Payment Rejected'
                      ) {
                        return `${receiptStore.nameEn} could not confirm receipt of ₹${Number(lastOrder.grandTotal).toFixed(2)}. Please contact the shop or place a new order.`;
                      }
                      if (
                        lastOrder.status === 'Payment Failed' ||
                        lastOrder.paymentStatus === 'failed'
                      ) {
                        return `Your ₹${Number(lastOrder.grandTotal).toFixed(2)} UPI payment to ${receiptStore.nameEn} was marked failed or cancelled. Tap any UPI app below or scan the QR to retry.`;
                      }
                      if (isLastOrderConfirmedPaid && lastOrder.paymentMethod === 'UPI') {
                        return `Trusted verification complete! ${receiptStore.nameEn} confirmed receipt of ₹${Number(lastOrder.grandTotal).toFixed(2)} and your order is confirmed.`;
                      }
                      if (isLastOrderUnverifiedClaim) {
                        return `Verification request sent to ${receiptStore.nameEn}. Payment is NOT marked Paid yet — your order confirms automatically once the shop owner verifies receipt of ₹${Number(lastOrder.grandTotal).toFixed(2)} in their UPI app.`;
                      }
                      if (lastOrder.paymentMethod === 'UPI') {
                        return deviceInfo.isMobile
                          ? `Tap your UPI app below to pay ₹${Number(lastOrder.grandTotal).toFixed(2)} to ${receiptStore.nameEn} with pre-filled shop UPI ID and exact amount, then return here to check status.`
                          : `Scan the QR code below with any UPI app on your phone to pay ₹${Number(lastOrder.grandTotal).toFixed(2)} to ${receiptStore.nameEn}, then check status below.`;
                      }
                      return lang === 'kn'
                        ? `ನಿಮ್ಮ Cash on Delivery ಆರ್ಡರ್ ಅನ್ನು ${receiptStore.nameKn} ನಲ್ಲಿ ದೃಢೀಕರಿಸಲಾಗಿದೆ. ವಿತರಣೆ ಅಥವಾ ಪಿಕಪ್ ಸಮಯದಲ್ಲಿ ನಗದು ಪಾವತಿಸಿ.`
                        : `Your Cash on Delivery order is confirmed with ${receiptStore.nameEn}. Pay cash at delivery or shop pickup counter and track every stage live.`;
                    })()}
                  </p>

                  {/* Return-from-UPI & Live Check Payment Status Banner */}
                  {lastOrder.paymentMethod === 'UPI' &&
                    !isLastOrderConfirmedPaid &&
                    !isLastOrderCancelledOrRejected && (
                      <div className="mt-3 rounded-xl border border-[#DCE6DF] bg-[#F4FAF6] p-3 text-left space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-[#1E5C3E]">
                              {returnedFromUpiApp
                                ? 'Returned from UPI app — check verification status'
                                : 'Live Payment Verification Status'}
                            </p>
                            <p className="text-[10.5px] text-[#4E5A52]">
                              Orders stay Pending/Unverified until payment is verified.
                            </p>
                          </div>
                          <button
                            type="button"
                            data-testid="check-payment-status-btn"
                            disabled={checkingStatus || !lastOrder.id}
                            onClick={() => {
                              if (lastOrder.id) {
                                void checkOrderPaymentStatus(lastOrder.id);
                              }
                            }}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#236B48] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1E5C3E] hover:bg-[#EAF5EE] disabled:opacity-55 cursor-pointer"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${checkingStatus ? 'animate-spin' : ''}`}
                            />
                            <span>
                              {checkingStatus ? 'Checking...' : 'Check Status'}
                            </span>
                          </button>
                        </div>
                        {statusCheckNote && (
                          <p className="rounded-lg bg-white/90 px-2.5 py-1.5 text-[11px] font-medium text-[#1F241F] border border-[#DCE6DF]">
                            {statusCheckNote}
                          </p>
                        )}
                      </div>
                    )}

                  {/* Active UPI Payment Action Panel while pending or failed */}
                  {isLastOrderPendingOrFailedUpi && lastOrder.upiUri && (
                    <div
                      data-testid="pending-upi-payment-panel"
                      className="mt-4 space-y-3 rounded-xl border border-[#DCE6DF] bg-[#FCFBF7] p-3.5 text-center"
                    >
                      <div className="flex items-center justify-between gap-2 text-left text-xs">
                        <span className="font-semibold text-[#1F241F]">
                          {storesMap?.[lastOrder.storeId]?.nameEn ??
                            getStoreMeta(lastOrder.storeId, shopOwnerships)
                              .nameEn}
                        </span>
                        <span className="rounded-md bg-[#EAF5EE] px-2 py-0.5 font-bold text-[#1E5C3E] tabular-nums">
                          ₹{Number(lastOrder.grandTotal).toFixed(2)}
                        </span>
                      </div>

                      {!deviceInfo.isMobile || showLastOrderQrOnMobile ? (
                        <div className="space-y-1.5">
                          <div
                            data-testid="desktop-upi-qr-card"
                            className="mx-auto flex h-48 w-48 items-center justify-center rounded-xl border border-[#EFEAE0] bg-white p-2"
                          >
                            {lastOrderQrLoading || !lastOrderQrDataUrl ? (
                              <Loader2 className="h-6 w-6 animate-spin text-[#236B48]" />
                            ) : (
                              <img
                                src={lastOrderQrDataUrl}
                                alt={`UPI QR code for ${lastOrder.orderNumber} ₹${Number(lastOrder.grandTotal).toFixed(2)}`}
                                className="h-full w-full object-contain"
                              />
                            )}
                          </div>
                          <p className="text-xs font-semibold text-[#1E5C3E]">
                            Scan with any UPI app
                          </p>
                        </div>
                      ) : null}

                      {/* Native <a href={deepLink}> UPI App Launch Buttons for zero-delay mobile deep linking */}
                      <div className="space-y-1.5 text-left">
                        <p className="text-[11px] font-semibold text-[#535852]">
                          {deviceInfo.isMobile
                            ? 'Tap a UPI app to pay exact amount directly:'
                            : 'Or launch a UPI app handler directly:'}
                        </p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {UPI_APP_OPTIONS.map((opt) => {
                            const appHref = buildUpiAppDeepLinkFromUri(
                              opt.id,
                              lastOrder.upiUri!
                            );
                            const isSelectedChannel =
                              (lastOrder.paymentChannel ?? upiChannel) === opt.id;
                            return (
                              <a
                                key={opt.id}
                                href={appHref}
                                data-testid={`upi-app-btn-${opt.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                                onClick={() =>
                                  void handleRetryWithUpiApp(opt.id, true)
                                }
                                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold text-[#1F241F] hover:bg-[#EAF5EE] cursor-pointer ${
                                  opt.id === 'Other UPI Apps' ? 'col-span-2' : ''
                                } ${isSelectedChannel ? 'bg-[#F4FAF6]' : 'bg-white'}`}
                                style={{
                                  borderColor: isSelectedChannel
                                    ? basketStore.accentHex
                                    : '#DCE6DF',
                                }}
                              >
                                <span
                                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[9px] font-bold"
                                  style={{
                                    backgroundColor: opt.badgeBg,
                                    color: opt.badgeFg,
                                  }}
                                >
                                  {opt.badgeText}
                                </span>
                                <span>{lang === 'kn' ? opt.labelKn : opt.labelEn}</span>
                                <ExternalLink className="h-3 w-3 text-[#6B7069]" />
                              </a>
                            );
                          })}
                        </div>
                      </div>

                      {deviceInfo.isMobile && (
                        <button
                          type="button"
                          onClick={() =>
                            setShowLastOrderQrOnMobile((prev) => !prev)
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#535852] underline hover:text-[#1F241F] cursor-pointer"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          <span>
                            {showLastOrderQrOnMobile
                              ? 'Hide QR Code'
                              : 'Show QR Code to scan from another phone'}
                          </span>
                        </button>
                      )}

                      {upiLaunchNotice && (
                        <div
                          data-testid="no-upi-app-warning"
                          className="rounded-lg border border-[#EED9B7] bg-[#FEF5E2] px-3 py-2 text-left text-[11px] font-medium text-[#7E520B] space-y-2"
                        >
                          <p>{upiLaunchNotice}</p>
                          <a
                            href={lastOrder.upiUri}
                            onClick={() =>
                              void handleRetryWithUpiApp('Other UPI Apps', true)
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#236B48] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1B5539]"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Open Any UPI App Chooser</span>
                          </a>
                        </div>
                      )}

                      {lastOrder.merchantUpiId && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#ECE7DC] bg-white px-2.5 py-1.5 text-left">
                          <div className="min-w-0">
                            <p className="text-[10px] font-medium uppercase tracking-wide text-[#757A73]">
                              Pre-filled Shop UPI ID
                            </p>
                            <p className="truncate font-mono text-xs font-semibold text-[#1F241F]">
                              {lastOrder.merchantUpiId}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyUpiText(lastOrder.merchantUpiId || '')
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#E2DCCE] bg-[#FCFBF7] px-2 py-1 text-[10.5px] font-semibold text-[#1F241F] hover:bg-[#F8F5EE] cursor-pointer"
                          >
                            {copiedMerchantUpi ? (
                              <>
                                <Check className="h-3 w-3 text-[#236B48]" />
                                <span className="text-[#236B48]">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}

                      {markPaidError && (
                        <p className="rounded-lg border border-[#F2D4C8] bg-[#FDF0EB] px-3 py-2 text-left text-[11px] font-medium text-[#B84A27]">
                          {markPaidError}
                        </p>
                      )}

                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          data-testid="i-have-paid-btn"
                          disabled={markingPaid || markingFailed || cancellingOrder}
                          onClick={() => void handleMarkOrderPaid()}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#236B48] px-4 py-3 text-xs font-bold text-white hover:bg-[#1B5539] disabled:opacity-55 cursor-pointer"
                        >
                          {markingPaid ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4" />
                          )}
                          <span>
                            {markingPaid
                              ? 'Requesting Verification...'
                              : 'I completed payment — Request Verification'}
                          </span>
                        </button>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            data-testid="payment-failed-try-again-btn"
                            disabled={markingPaid || markingFailed || cancellingOrder}
                            onClick={() => void handleMarkOrderPaymentFailed()}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#F0CFC2] bg-[#FDF0EB] px-3 py-2.5 text-[11px] font-semibold text-[#B84A27] hover:bg-[#f9e1d8] disabled:opacity-55 cursor-pointer"
                          >
                            {markingFailed ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {markingFailed ? 'Updating...' : 'Payment failed'}
                            </span>
                          </button>
                          <button
                            type="button"
                            data-testid="cancel-unpaid-order-btn"
                            disabled={markingPaid || markingFailed || cancellingOrder}
                            onClick={() => void handleCancelUnpaidOrder()}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-[11px] font-semibold text-[#4D524C] hover:bg-[#F8F5EE] disabled:opacity-55 cursor-pointer"
                          >
                            {cancellingOrder ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <X className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {cancellingOrder ? 'Cancelling...' : 'Cancel Order'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="mt-4 space-y-2 rounded-xl bg-[#F8F5EE] p-3.5 text-xs text-[#3C413B]">
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6B7069]">
                        {lang === 'kn' ? 'ಗ್ರಾಹಕರು' : 'Customer'}
                      </span>
                      <span className="font-semibold text-right">
                        {lastOrder.customerName} ({lastOrder.customerPhone})
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6B7069]">
                        {lang === 'kn' ? 'ವಿತರಣಾ ವಿಧಾನ' : 'Fulfilment'}
                      </span>
                      <span className="font-semibold">
                        {
                          FULFILMENT_OPTIONS.find(
                            (f) => f.id === lastOrder.fulfilmentMode
                          )?.[lang === 'kn' ? 'labelKn' : 'labelEn']
                        }
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6B7069]">
                        {lang === 'kn' ? 'ವೇಳಾಪಟ್ಟಿ' : 'Schedule'}
                      </span>
                      <span className="font-semibold text-right tabular-nums text-[#1E5C3E]">
                        {lastOrder.scheduleType === 'scheduled' &&
                        lastOrder.scheduledDate &&
                        lastOrder.scheduledSlot
                          ? formatScheduledDisplay(
                              lastOrder.scheduledDate,
                              lastOrder.scheduledSlot,
                              lang
                            )
                          : lastOrder.fulfilmentMode === 'self-pickup'
                            ? lang === 'kn'
                              ? 'ತಕ್ಷಣದ ಪಿಕಪ್'
                              : 'Instant Pickup'
                            : lang === 'kn'
                              ? 'ತಕ್ಷಣದ ವಿತರಣೆ'
                              : 'Instant Delivery'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6B7069]">
                        {lang === 'kn' ? 'ಪಾವತಿ ವಿಧಾನ' : 'Payment Method'}
                      </span>
                      <span className="font-semibold text-right">
                        {lastOrder.paymentMethod === 'COD'
                          ? 'Cash on Delivery (COD)'
                          : 'UPI'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#6B7069]">
                        {lang === 'kn' ? 'ಪಾವತಿ ಸ್ಥಿತಿ' : 'Payment Status'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                          lastOrder.paymentStatus === 'confirmed' ||
                          lastOrder.paymentStatus === 'Payment Verified' ||
                          lastOrder.paymentStatus === 'Paid'
                            ? 'bg-[#EAF5EE] text-[#1E5C3E]'
                            : lastOrder.paymentStatus === 'failed' ||
                                lastOrder.paymentStatus === 'Payment Rejected'
                              ? 'bg-[#FDF0EB] text-[#B84A27]'
                              : 'bg-[#FEF5E2] text-[#8E5B0C]'
                        }`}
                      >
                        {lastOrder.paymentStatus}
                      </span>
                    </div>
                    {lastOrder.utrNumber && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#6B7069]">
                          {lang === 'kn' ? 'UTR ಸಂಖ್ಯೆ' : 'UTR Reference'}
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#1F241F]">
                          <span className="max-w-[165px] truncate">
                            {lastOrder.utrNumber}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                typeof navigator !== 'undefined' &&
                                navigator.clipboard &&
                                lastOrder.utrNumber
                              ) {
                                navigator.clipboard
                                  .writeText(lastOrder.utrNumber)
                                  .then(() => {
                                    setCopiedUtrReceipt(true);
                                    setTimeout(
                                      () => setCopiedUtrReceipt(false),
                                      1800
                                    );
                                  })
                                  .catch(() => {});
                              }
                            }}
                            title="Copy UTR Number"
                            className="rounded border border-[#E5DFD3] bg-white p-1 text-[#555A54] hover:text-[#1F241F] cursor-pointer"
                          >
                            {copiedUtrReceipt ? (
                              <Check className="h-3 w-3 text-[#236B48]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </span>
                      </div>
                    )}
                    {lastOrder.merchantUpiId && (
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6B7069]">
                          {lang === 'kn' ? 'ಅಂಗಡಿ UPI ID' : 'Shop UPI ID'}
                        </span>
                        <span className="font-mono text-[11px] font-medium">
                          {lastOrder.merchantUpiId}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <span className="text-[#6B7069]">
                        {lang === 'kn' ? 'ಆರ್ಡರ್ ಸ್ಥಿತಿ' : 'Order Status'}
                      </span>
                      <span className="font-semibold text-[#1F241F]">
                        {lastOrder.status}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[#E6DFD1] pt-2 text-sm font-bold text-[#1F241F] tabular-nums">
                      <span>
                        {lastOrder.paymentMethod === 'UPI'
                          ? lang === 'kn'
                            ? 'ಒಟ್ಟು UPI ಮೊತ್ತ'
                            : 'UPI Payable'
                          : lang === 'kn'
                            ? 'ಪಾವತಿಸಬೇಕಾದ ನಗದು'
                            : 'Cash Payable'}
                      </span>
                      <span>₹{Number(lastOrder.grandTotal).toFixed(2)}</span>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        onDismissLastOrder();
                        onCloseDrawer();
                        onOpenCustomerOrders();
                      }}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#236B48] py-2.5 text-xs font-semibold text-white hover:opacity-95 cursor-pointer"
                    >
                      <ClipboardList className="h-3.5 w-3.5" />
                      <span>
                        {lang === 'kn'
                          ? 'ಆರ್ಡರ್ ಟ್ರ್ಯಾಕ್ ಮಾಡಿ'
                          : 'Track Order Live'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDismissLastOrder();
                        onCloseDrawer();
                      }}
                      className="w-full rounded-xl border border-[#ECE7DC] bg-[#F8F5EE] py-2.5 text-xs font-semibold text-[#1F241F] hover:bg-[#EFEAE0] cursor-pointer"
                    >
                      {lang === 'kn'
                        ? 'ಹೊಸ ಖರೀದಿ ಮುಂದುವರಿಸಿ'
                        : 'Continue Shopping'}
                    </button>
                  </div>
                </div>
              ) : summary.totalCount === 0 ? (
                /* Empty Basket State */
                <div className="flex flex-col items-center justify-center rounded-2xl border border-[#ECE7DC] bg-white px-6 py-14 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF7F0] text-[#8E938B]">
                    <ShoppingBasket className="h-6 w-6" />
                  </span>
                  <h3 className="font-display mt-3 text-lg font-semibold text-[#1F241F]">
                    {lang === 'kn'
                      ? 'ನಿಮ್ಮ ಬುಟ್ಟಿ ಇನ್ನೂ ಖಾಲಿಯಾಗಿದೆ'
                      : 'Your courtyard basket is empty'}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#666B64]">
                    {lang === 'kn'
                      ? 'ನಿಮ್ಮ ಆಯ್ಕೆಯ ಅಂಗಡಿಯಿಂದ ದಿನಸಿ ಸೇರಿಸಿ ಅಥವಾ ಧ್ವನಿ/ಚಿತ್ರ ಚೀಟಿ ಬಳಸಿ.'
                      : 'Add daily staples from your chosen shop or use Voice / Photo Chitha.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Transferred Basket Confirmation Banner */}
                  {transferredNotice && (
                    <div className="flex items-start justify-between gap-2.5 rounded-2xl border border-[#CBE5D6] bg-[#EAF5EE] p-3.5 text-xs text-[#1E5C3E]">
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#236B48]" />
                        <div>
                          <p className="font-semibold text-[#164A31]">
                            {lang === 'kn'
                              ? `ಸಂಪೂರ್ಣ ಬುಟ್ಟಿ ${transferredNotice.shopName} ಗೆ ವರ್ಗಾಯಿಸಲಾಗಿದೆ`
                              : `Complete Basket Transferred to ${transferredNotice.shopName}`}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#2C6B4B]">
                            {lang === 'kn'
                              ? `ಎಲ್ಲಾ ${transferredNotice.itemCount} ವಸ್ತುಗಳ ಲೈವ್ ಬೆಲೆ ಮತ್ತು ಸ್ಟಾಕ್ ಪರಿಶೀಲಿಸಲಾಗಿದೆ — ಒಂದೇ ಅಂಗಡಿಯಲ್ಲಿ ಆರ್ಡರ್ ದೃಢೀಕರಿಸಿ.`
                              : `All ${transferredNotice.itemCount} items verified with live shop-specific prices and stock. Review below and place ONE order with ONE shop.`}
                          </p>
                        </div>
                      </div>
                      {onDismissTransferredNotice && (
                        <button
                          type="button"
                          onClick={onDismissTransferredNotice}
                          aria-label="Dismiss transfer notice"
                          className="rounded-lg p-1 text-[#236B48] hover:bg-white/60 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {/* Quick Missing Items Finder Option inside Basket */}
                  {onOpenMissingItemsFinder && (
                    <button
                      type="button"
                      onClick={() => {
                        onCloseDrawer();
                        onOpenMissingItemsFinder();
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#DCEAE1] bg-[#F4FAF6] px-3.5 py-2.5 text-left text-xs font-semibold text-[#1E5C3E] hover:bg-[#EAF5EE] transition-colors cursor-pointer"
                    >
                      <span>
                        {lang === 'kn'
                          ? 'ಈ ಅಂಗಡಿಯಲ್ಲಿಲ್ಲದ ಇನ್ನಷ್ಟು ವಸ್ತುಗಳು ಬೇಕೇ? ಎಲ್ಲಾ ಅಂಗಡಿಗಳಲ್ಲಿ ಹುಡುಕಿ'
                          : 'Do you need any items that are unavailable in this shop?'}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#236B48]" />
                    </button>
                  )}

                  {/* Whole-Basket Single-Shop Fallback Warning */}
                  {summary.insufficientItems.length > 0 && (
                    <div className="rounded-2xl border border-[#F2D4C8] bg-[#FDF0EB] p-3.5">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B84A27]" />
                        <div className="flex-1 text-xs">
                          <p className="font-semibold text-[#8E3519]">
                            {lang === 'kn'
                              ? `${summary.insufficientItems.length} ವಸ್ತುಗಳಿಗೆ ಸಾಕಷ್ಟು ಸ್ಟಾಕ್ ಇಲ್ಲ`
                              : `${summary.insufficientItems.length} item${
                                  summary.insufficientItems.length > 1
                                    ? 's'
                                    : ''
                                } unavailable or exceeds stock at ${basketStore.nameEn}`}
                          </p>
                          {bestCompleteAltShop ? (
                            <>
                              <p className="mt-1 text-[#7A4432]">
                                {lang === 'kn'
                                  ? `${bestCompleteAltShop.nameKn} (${storeDistances[bestCompleteAltShop.id]} km) ನಿಮ್ಮ ಸಂಪೂರ್ಣ ಬುಟ್ಟಿಯನ್ನು ಒಂದೇ ಅಂಗಡಿಯಲ್ಲಿ ಪೂರೈಸಬಲ್ಲದು.`
                                  : `${bestCompleteAltShop.nameEn} (${storeDistances[bestCompleteAltShop.id]} km) has 100% of your basket & weights in stock.`}
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  onSwitchEntireBasketToShop(
                                    bestCompleteAltShop.id
                                  )
                                }
                                className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                                style={{
                                  backgroundColor:
                                    bestCompleteAltShop.accentHex,
                                }}
                              >
                                <Store className="h-3.5 w-3.5" />
                                <span>
                                  {lang === 'kn'
                                    ? `ಸಂಪೂರ್ಣ ಬುಟ್ಟಿಯನ್ನು ${bestCompleteAltShop.nameKn} ಗೆ ಬದಲಿಸಿ`
                                    : `Switch Entire Basket to ${bestCompleteAltShop.nameEn}`}
                                </span>
                              </button>
                            </>
                          ) : (
                            <p className="mt-1 text-[#7A4432]">
                              {lang === 'kn'
                                ? 'ಒಂದೇ ಹತ್ತಿರದ ಅಂಗಡಿಯಲ್ಲಿ ಎಲ್ಲಾ ವಸ್ತುಗಳು ಲಭ್ಯವಿಲ್ಲ. ಆರ್ಡರ್ ದೃಢೀಕರಿಸಲು ಕೆಳಗಿನ ಪ್ರಮಾಣವನ್ನು ಕಡಿಮೆ ಮಾಡಿ ಅಥವಾ ತೆಗೆದುಹಾಕಿ.'
                                : 'No single nearby shop can fulfil the entire basket right now. Adjust weights/quantities or remove unavailable item(s) below without splitting your order.'}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Single Selected Store Basket Card */}
                  <div className="overflow-hidden rounded-2xl border border-[#ECE7DC] bg-white">
                    <div
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                      style={{ backgroundColor: basketStore.washHex }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold"
                          style={{ color: basketStore.accentHex }}
                        >
                          {basketStore.monogram}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-xs font-semibold text-[#1F241F]">
                              {lang === 'kn'
                                ? basketStore.nameKn
                                : basketStore.nameEn}
                            </p>
                            <span
                              data-testid={`basket-live-status-${basketStore.id}`}
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase shrink-0 ${
                                liveStatus.isOpen
                                  ? 'bg-[#EAF5EE] text-[#1D5A3C]'
                                  : 'bg-[#FDF0EB] text-[#A23B1D]'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  liveStatus.isOpen
                                    ? 'bg-[#236B48] animate-pulse'
                                    : 'bg-[#B84A27]'
                                }`}
                              />
                              LIVE {liveStatus.isOpen ? 'OPEN' : 'CLOSED'}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#555A54] tabular-nums">
                            {hasConfirmedLocation
                              ? `${storeDistances[basketStore.id]} km • `
                              : `${lang === 'kn' ? basketStore.areaKn : basketStore.areaEn} • `}
                            {lang === 'kn'
                              ? liveStatus.formattedHoursKn
                              : liveStatus.formattedHoursEn}
                          </p>
                        </div>
                      </div>

                      <span
                        className="text-xs font-bold tabular-nums shrink-0"
                        style={{ color: basketStore.accentHex }}
                      >
                        ₹{summary.subtotal}
                      </span>
                    </div>

                    {!liveStatus.isOpen && (
                      <div
                        data-testid="basket-shop-closed-banner"
                        className="flex items-center gap-2 border-b border-[#F2D4C8] bg-[#FDF0EB] px-3.5 py-2 text-[11px] font-medium text-[#8E3519]"
                      >
                        <Clock className="h-3.5 w-3.5 shrink-0 text-[#B84A27]" />
                        <span>
                          {lang === 'kn'
                            ? `ಅಂಗಡಿ ಮುಚ್ಚಿದೆ (ಸಮಯ: ${liveStatus.formattedHoursKn}). ಅಂಗಡಿ ತೆರೆದ ನಂತರವೇ ಹೊಸ ಆರ್ಡರ್ ಮಾಡಬಹುದು.`
                            : `Shop Closed (Hours: ${liveStatus.formattedHoursEn}). New orders cannot be placed until this shop reopens.`}
                        </span>
                      </div>
                    )}

                    {/* Discount status strip */}
                    <div className="border-b border-[#F2EDE3] bg-[#FCFBF7] px-3.5 py-1.5 text-[11px] font-medium text-[#5F645E] tabular-nums">
                      {summary.discount > 0 ? (
                        <span
                          className="font-semibold"
                          style={{ color: basketStore.accentHex }}
                        >
                          ✓{' '}
                          {lang === 'kn'
                            ? `₹${summary.discount} ರಿಯಾಯಿತಿ ಅನ್ವಯವಾಗಿದೆ`
                            : `₹${summary.discount} basket discount applied`}
                        </span>
                      ) : (
                        <span>
                          {lang === 'kn'
                            ? `₹${basketStore.discountAmount} ಉಳಿಸಲು ಈ ಅಂಗಡಿಯಲ್ಲಿ ₹${summary.remainingForDiscount} ಸೇರಿಸಿ`
                            : `Add ₹${summary.remainingForDiscount} more at this shop for ₹${basketStore.discountAmount} off`}
                        </span>
                      )}
                    </div>

                    <ul className="divide-y divide-[#F4EFE6] px-3.5">
                      {summary.validItems.map((entry) => {
                        const product = catalogMap[entry.productId];
                        if (!product) return null;
                        const unitCfg = getUnitConfigForStore(
                          product,
                          cartStoreId
                        );
                        const availQty = getStockQty(
                          entry.productId,
                          cartStoreId
                        );
                        const inStock =
                          Boolean(
                            stockMatrix[entry.productId]?.[cartStoreId]
                          ) && availQty >= unitCfg.minOrderBaseQty;
                        const exceedsStock =
                          inStock && entry.quantity > availQty;
                        const atMaxStock =
                          entry.quantity + unitCfg.stepBaseQty > availQty;
                        const lineTotal = computeLinePrice(
                          entry.quantity,
                          product.price,
                          unitCfg
                        );
                        const qtyLabel = formatBaseQty(
                          entry.quantity,
                          unitCfg,
                          lang
                        );
                        const availLabel = formatBaseQty(
                          availQty,
                          unitCfg,
                          lang
                        );

                        return (
                          <li
                            key={entry.productId}
                            className="flex items-center justify-between gap-2.5 py-3"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#F0EBE1] bg-white p-1.5">
                                <ProductImage
                                  src={product.image}
                                  alt={product.nameEn}
                                  fallbackIconClassName="h-5 w-5 text-[#9EA29A]"
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-[#1F241F]">
                                  {lang === 'kn'
                                    ? product.nameKn
                                    : product.nameEn}
                                </p>
                                <p className="text-[11px] text-[#7A7E77] tabular-nums">
                                  {qtyLabel} •{' '}
                                  {formatPricePerUnit(
                                    product.price,
                                    unitCfg,
                                    lang
                                  )}{' '}
                                  ={' '}
                                  <strong className="text-[#1F241F]">
                                    ₹{lineTotal}
                                  </strong>
                                </p>
                                {!inStock ? (
                                  <p className="text-[10px] font-semibold text-[#B84A27]">
                                    {lang === 'kn'
                                      ? 'ಸ್ಟಾಕ್ ಇಲ್ಲ'
                                      : 'Out of stock'}
                                  </p>
                                ) : exceedsStock ? (
                                  <p className="text-[10px] font-semibold text-[#B84A27] tabular-nums">
                                    {lang === 'kn'
                                      ? `ಕೇವಲ ${availLabel} ಲಭ್ಯವಿದೆ`
                                      : `Only ${availLabel} available in stock`}
                                  </p>
                                ) : null}
                              </div>
                            </div>

                            <div className="inline-flex items-center rounded-lg border border-[#ECE7DC] bg-[#F8F5EE] p-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateCartQty(
                                    entry.productId,
                                    -unitCfg.stepBaseQty
                                  )
                                }
                                aria-label="Decrease quantity"
                                className="flex h-6 w-6 items-center justify-center rounded-md bg-white text-[#1F241F] cursor-pointer"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="min-w-[44px] px-1 text-center text-[11px] font-bold text-[#1F241F] tabular-nums whitespace-nowrap">
                                {qtyLabel}
                              </span>
                              <button
                                type="button"
                                disabled={!liveStatus.isOpen || !inStock || atMaxStock}
                                onClick={() =>
                                  onUpdateCartQty(
                                    entry.productId,
                                    unitCfg.stepBaseQty
                                  )
                                }
                                aria-label="Increase quantity"
                                title={
                                  !liveStatus.isOpen
                                    ? 'Shop Closed'
                                    : atMaxStock
                                      ? `Max available stock (${availLabel})`
                                      : undefined
                                }
                                className="flex h-6 w-6 items-center justify-center rounded-md text-white disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                                style={{
                                  backgroundColor: basketStore.accentHex,
                                }}
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {/* Fulfilment Mode Selector (Self Pickup & Shop Delivery) */}
                  <div className="rounded-2xl border border-[#ECE7DC] bg-white p-4">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#1F241F]">
                        {lang === 'kn'
                          ? 'ವಿತರಣೆ ಅಥವಾ ಸ್ವಯಂ ಪಿಕಪ್ ಆಯ್ಕೆಮಾಡಿ'
                          : 'Choose Self Pickup or Shop Delivery'}
                      </h3>

                      {hasConfirmedLocation ? (
                        cartStoreServiceability.isDeliveryAvailable ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#CEE6D7] bg-[#EAF5EE] px-2 py-0.5 text-[10px] font-semibold text-[#1E5C3E] tabular-nums">
                            <CheckCircle2 className="h-3 w-3 text-[#236B48]" />
                            {lang === 'kn'
                              ? 'ವಿತರಣೆ ಲಭ್ಯವಿದೆ'
                              : 'Delivery Available'}{' '}
                            ({cartStoreServiceability.distanceKm} /{' '}
                            {cartStoreServiceability.maxDeliveryRadiusKm} km)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#F2D4C8] bg-[#FDF0EB] px-2 py-0.5 text-[10px] font-semibold text-[#9E3C1D] tabular-nums">
                            <AlertTriangle className="h-3 w-3 text-[#B84A27]" />
                            {lang === 'kn'
                              ? 'ವಿತರಣಾ ವ್ಯಾಪ್ತಿಯ ಹೊರಗೆ'
                              : 'Outside Delivery Area'}
                          </span>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={onOpenLocationPicker}
                          className="inline-flex items-center gap-1 rounded-md border border-[#DCE6DF] bg-[#EAF5EE] px-2 py-0.5 text-[10px] font-semibold text-[#236B48] hover:bg-[#DCF0E3] cursor-pointer"
                        >
                          <MapPin className="h-3 w-3" />
                          <span>
                            {lang === 'kn'
                              ? 'ಸ್ಥಳ ದೃಢೀಕರಿಸಿ'
                              : 'Confirm Location'}
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {FULFILMENT_OPTIONS.map((opt) => {
                        const isDeliveryBlocked =
                          opt.id === 'shop-delivery' && isOutsideDeliveryArea;
                        const needsLocationConfirm =
                          opt.id === 'shop-delivery' && !hasConfirmedLocation;
                        const selected =
                          effectiveFulfilmentMode === opt.id &&
                          !isDeliveryBlocked &&
                          !needsLocationConfirm;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isDeliveryBlocked}
                            onClick={() => {
                              if (isDeliveryBlocked) return;
                              if (needsLocationConfirm) {
                                setFormError(
                                  lang === 'kn'
                                    ? 'ಅಂಗಡಿ ವಿತರಣೆ ಪರಿಶೀಲಿಸಲು ದಯವಿಟ್ಟು ಮೊದಲು ನಿಮ್ಮ ಸ್ಥಳವನ್ನು ಆಯ್ಕೆಮಾಡಿ.'
                                    : 'Please select your location first to check if Shop Delivery is available.'
                                );
                                onOpenLocationPicker();
                                return;
                              }
                              setFormError(null);
                              onSelectFulfilment(opt.id);
                            }}
                            className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-all ${
                              isDeliveryBlocked
                                ? 'cursor-not-allowed opacity-55'
                                : 'cursor-pointer'
                            }`}
                            style={
                              selected
                                ? {
                                    borderColor: basketStore.accentHex,
                                    backgroundColor: basketStore.washHex,
                                  }
                                : {
                                    borderColor: '#ECE7DC',
                                    backgroundColor: '#FCFBF7',
                                  }
                            }
                          >
                            <div className="flex items-center gap-2.5">
                              <span
                                style={{
                                  color: selected
                                    ? basketStore.accentHex
                                    : '#6B7069',
                                }}
                              >
                                {opt.id === 'self-pickup' ? (
                                  <PackageCheck className="h-4 w-4" />
                                ) : (
                                  <Store className="h-4 w-4" />
                                )}
                              </span>
                              <div>
                                <p className="text-xs font-semibold text-[#1F241F]">
                                  {lang === 'kn' ? opt.labelKn : opt.labelEn}
                                </p>
                                <p className="text-[11px] text-[#666B64]">
                                  {isDeliveryBlocked
                                    ? lang === 'kn'
                                      ? `ವಿತರಣಾ ವ್ಯಾಪ್ತಿಯ ಹೊರಗೆ (ಗರಿಷ್ಠ ${cartStoreServiceability.maxDeliveryRadiusKm} km)`
                                      : `Outside Delivery Area (max ${cartStoreServiceability.maxDeliveryRadiusKm} km)`
                                    : needsLocationConfirm
                                      ? lang === 'kn'
                                        ? 'ವಿತರಣಾ ಲಭ್ಯತೆ ಪರಿಶೀಲಿಸಲು ಮೊದಲು ಸ್ಥಳ ಆಯ್ಕೆಮಾಡಿ'
                                        : 'Select your location first to check delivery availability'
                                      : lang === 'kn'
                                        ? opt.descKn
                                        : opt.descEn}
                                </p>
                              </div>
                            </div>
                            <span className="text-xs font-bold text-[#1F241F] tabular-nums shrink-0 ml-2">
                              {isDeliveryBlocked
                                ? lang === 'kn'
                                  ? 'ಲಭ್ಯವಿಲ್ಲ'
                                  : 'Unavailable'
                                : needsLocationConfirm
                                  ? lang === 'kn'
                                    ? 'ಸ್ಥಳ ಆಯ್ಕೆಮಾಡಿ'
                                    : 'Set Location'
                                  : opt.fee === 0
                                    ? lang === 'kn'
                                      ? 'ಉಚಿತ'
                                      : 'Free'
                                    : `₹${opt.fee}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Instant vs Scheduled Slot Selector for Shop Delivery & Self Pickup */}
                    <div className="mt-3 rounded-xl border border-[#ECE7DC] bg-[#FCFBF7] p-3 space-y-2.5">
                      <p className="text-[11px] font-semibold text-[#1F241F]">
                        {effectiveFulfilmentMode === 'self-pickup'
                          ? lang === 'kn'
                            ? 'ಪಿಕಪ್ ಸಮಯ ಆಯ್ಕೆಮಾಡಿ'
                            : 'Self-Pickup Timing'
                          : lang === 'kn'
                            ? 'ವಿತರಣಾ ಸಮಯ ಆಯ್ಕೆಮಾಡಿ'
                            : 'Delivery Timing'}
                      </p>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setScheduleType('instant');
                            setFormError(null);
                          }}
                          className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors cursor-pointer ${
                            scheduleType === 'instant'
                              ? 'border-[#236B48] bg-[#EAF5EE] text-[#1E5C3E]'
                              : 'border-[#E5DFD3] bg-white text-[#555A54]'
                          }`}
                        >
                          <span className="block">
                            {effectiveFulfilmentMode === 'self-pickup'
                              ? lang === 'kn'
                                ? 'ತಕ್ಷಣದ ಪಿಕಪ್'
                                : 'Instant Pickup'
                              : lang === 'kn'
                                ? 'ತಕ್ಷಣದ ವಿತರಣೆ'
                                : 'Instant Delivery'}
                          </span>
                          <span className="mt-0.5 block text-[10px] font-normal opacity-80">
                            {effectiveFulfilmentMode === 'self-pickup'
                              ? lang === 'kn'
                                ? 'ತಯಾರಾದ ತಕ್ಷಣ ಪಡೆಯಿರಿ'
                                : 'Collect as soon as packed'
                              : lang === 'kn'
                                ? 'ತಕ್ಷಣ ಅಂಗಡಿಯಿಂದ ಕಳುಹಿಸಲಾಗುತ್ತದೆ'
                                : 'Immediate dispatch from shop'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setScheduleType('scheduled');
                            setFormError(null);
                          }}
                          className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors cursor-pointer ${
                            scheduleType === 'scheduled'
                              ? 'border-[#236B48] bg-[#EAF5EE] text-[#1E5C3E]'
                              : 'border-[#E5DFD3] bg-white text-[#555A54]'
                          }`}
                        >
                          <span className="block">
                            {effectiveFulfilmentMode === 'self-pickup'
                              ? lang === 'kn'
                                ? 'ನಿಗದಿತ ಪಿಕಪ್'
                                : 'Scheduled Self-Pickup'
                              : lang === 'kn'
                                ? 'ನಿಗದಿತ ವಿತರಣೆ'
                                : 'Scheduled Delivery'}
                          </span>
                          <span className="mt-0.5 block text-[10px] font-normal opacity-80">
                            {lang === 'kn'
                              ? 'ದಿನಾಂಕ & ಸಮಯದ ಸ್ಲಾಟ್ ಆಯ್ಕೆ'
                              : 'Pick preferred date & slot'}
                          </span>
                        </button>
                      </div>

                      {scheduleType === 'scheduled' && (
                        <div className="space-y-2 pt-1">
                          <div>
                            <label className="mb-1 block text-[10.5px] font-semibold text-[#555A54]">
                              {lang === 'kn' ? 'ದಿನಾಂಕ ಆಯ್ಕೆಮಾಡಿ' : 'Select Date'}
                            </label>
                            <div className="flex flex-wrap gap-1.5">
                              {scheduleDates.map((d) => (
                                <button
                                  key={d.dateStr}
                                  type="button"
                                  onClick={() => {
                                    setScheduledDate(d.dateStr);
                                    setFormError(null);
                                  }}
                                  className={`rounded-lg border px-2 py-1 text-[10.5px] font-semibold cursor-pointer ${
                                    scheduledDate === d.dateStr
                                      ? 'border-[#236B48] bg-[#236B48] text-white'
                                      : 'border-[#E5DFD3] bg-white text-[#3C413B] hover:bg-[#F8F5EE]'
                                  }`}
                                >
                                  {lang === 'kn' ? d.labelKn : d.labelEn}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div>
                            <label className="mb-1 flex items-center justify-between text-[10.5px] font-semibold text-[#555A54]">
                              <span>
                                {lang === 'kn'
                                  ? 'ಲಭ್ಯವಿರುವ ಸಮಯದ ಸ್ಲಾಟ್‌ಗಳು'
                                  : 'Available Time Slots'}
                              </span>
                              <span className="font-normal text-[#7A7E77] tabular-nums">
                                {lang === 'kn'
                                  ? liveStatus.formattedHoursKn
                                  : liveStatus.formattedHoursEn}
                              </span>
                            </label>

                            {availableSlots.length === 0 ? (
                              <p className="rounded-lg border border-[#EED9B7] bg-[#FEF5E2] px-2.5 py-2 text-[11px] text-[#8E5B0C]">
                                {lang === 'kn'
                                  ? 'ಇಂದಿಗೆ ಉಳಿದ ಸ್ಲಾಟ್‌ಗಳಿಲ್ಲ — ದಯವಿಟ್ಟು ನಾಳೆ ಅಥವಾ ಮುಂದಿನ ದಿನಾಂಕ ಆಯ್ಕೆಮಾಡಿ.'
                                  : 'No remaining slots today within shop hours — please choose Tomorrow or another upcoming date.'}
                              </p>
                            ) : (
                              <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto soft-scroll pr-0.5">
                                {availableSlots.map((slot) => (
                                  <button
                                    key={slot.label}
                                    type="button"
                                    onClick={() => {
                                      setScheduledSlot(slot.label);
                                      setFormError(null);
                                    }}
                                    className={`rounded-lg border px-2 py-1.5 text-[10.5px] font-semibold tabular-nums cursor-pointer ${
                                      scheduledSlot === slot.label
                                        ? 'border-[#236B48] bg-[#EAF5EE] text-[#1E5C3E]'
                                        : 'border-[#E5DFD3] bg-white text-[#3C413B] hover:bg-[#F8F5EE]'
                                    }`}
                                  >
                                    {slot.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {isOutsideDeliveryArea && (
                      <div className="mt-2.5 flex items-start justify-between gap-2 rounded-xl border border-[#F2D4C8] bg-[#FDF0EB] px-3 py-2 text-[11px] text-[#8E3519]">
                        <span className="leading-snug tabular-nums">
                          {lang === 'kn'
                            ? `ವಿತರಣಾ ವ್ಯಾಪ್ತಿಯ ಹೊರಗೆ: ನಿಮ್ಮ ಸ್ಥಳವು ${cartStoreServiceability.distanceKm} km ದೂರದಲ್ಲಿದೆ (ಗರಿಷ್ಠ ${cartStoreServiceability.maxDeliveryRadiusKm} km). ಸ್ವಯಂ ಪಿಕಪ್ ಆಯ್ಕೆಮಾಡಲಾಗಿದೆ.`
                            : `Outside Delivery Area: Your location is ${cartStoreServiceability.distanceKm} km away (shop max: ${cartStoreServiceability.maxDeliveryRadiusKm} km). Self Pickup is selected instead, or change your address.`}
                        </span>
                        <button
                          type="button"
                          onClick={onOpenLocationPicker}
                          className="shrink-0 font-semibold underline hover:text-[#66230E] cursor-pointer"
                        >
                          {lang === 'kn' ? 'ಬದಲಿಸಿ' : 'Change'}
                        </button>
                      </div>
                    )}

                    {!hasConfirmedLocation && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[#CEE6D7] bg-[#F4FAF6] px-3 py-2 text-[11px] text-[#1E5C3E]">
                        <span className="leading-snug">
                          {lang === 'kn'
                            ? `${basketStore.nameKn} ವಿತರಣೆ ಲಭ್ಯವಿದೆಯೇ ಎಂದು ಪರಿಶೀಲಿಸಲು ಮೊದಲು ನಿಮ್ಮ ಸ್ಥಳವನ್ನು ಆಯ್ಕೆಮಾಡಿ, ಅಥವಾ ಸ್ವಯಂ ಪಿಕಪ್ ಆಯ್ಕೆಮಾಡಿ.`
                            : `Please select your location first to check delivery availability for ${basketStore.nameEn}, or continue with Self Pickup.`}
                        </span>
                        <button
                          type="button"
                          onClick={onOpenLocationPicker}
                          className="shrink-0 font-semibold underline hover:text-[#15422B] cursor-pointer"
                        >
                          {lang === 'kn' ? 'ಸ್ಥಳ ಆಯ್ಕೆಮಾಡಿ' : 'Select Location'}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Customer Contact & Payment Method Form (UPI QR Code + Cash on Delivery) */}
                  <form
                    id="kirana-checkout-form"
                    onSubmit={handleCheckoutSubmit}
                    className="rounded-2xl border border-[#ECE7DC] bg-white p-4 space-y-3.5"
                  >
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#1F241F]">
                      {lang === 'kn'
                        ? 'ಪಾವತಿ ವಿಧಾನ ಆಯ್ಕೆಮಾಡಿ'
                        : 'Select Payment Method'}
                    </h3>

                    {/* Two Clean Highlighted Payment Method Cards */}
                    <div className="space-y-2">
                      {/* Option 1: UPI QR Code Payment */}
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('UPI');
                          setFormError(null);
                        }}
                        className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-all cursor-pointer ${
                          !hasMerchantUpi ? 'opacity-80' : ''
                        }`}
                        style={
                          paymentMethod === 'UPI'
                            ? {
                                borderColor: basketStore.accentHex,
                                backgroundColor: basketStore.washHex,
                                boxShadow: `0 0 0 1px ${basketStore.accentHex}`,
                              }
                            : {
                                borderColor: '#ECE7DC',
                                backgroundColor: '#FCFBF7',
                              }
                        }
                      >
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white border border-[#E6DFD1]"
                          style={{
                            color:
                              paymentMethod === 'UPI'
                                ? basketStore.accentHex
                                : '#646962',
                          }}
                        >
                          <QrCode className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#1F241F]">
                              {lang === 'kn'
                                ? 'UPI ಪಾವತಿ (GPay, PhonePe, Paytm, BHIM)'
                                : 'Pay with UPI'}
                            </p>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                paymentMethod === 'UPI'
                                  ? 'border-transparent text-white'
                                  : 'border-[#C9C2B4] bg-white'
                              }`}
                              style={
                                paymentMethod === 'UPI'
                                  ? { backgroundColor: basketStore.accentHex }
                                  : undefined
                              }
                            >
                              {paymentMethod === 'UPI' && (
                                <Check className="h-2.5 w-2.5" />
                              )}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#5F645E]">
                            {!hasMerchantUpi
                              ? 'This shop has not set up UPI yet'
                              : lang === 'kn'
                                ? 'GPay, PhonePe, Paytm, BHIM ಮತ್ತು ಯಾವುದೇ UPI ಆ್ಯಪ್ ಮೂಲಕ ಪಾವತಿಸಿ'
                                : 'Google Pay, PhonePe, Paytm, BHIM & any UPI app'}
                          </p>
                        </div>
                      </button>

                      {/* Option 2: Cash on Delivery (COD) */}
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('COD');
                          setFormError(null);
                        }}
                        className="flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-all cursor-pointer"
                        style={
                          isCodSelected
                            ? {
                                borderColor: basketStore.accentHex,
                                backgroundColor: basketStore.washHex,
                                boxShadow: `0 0 0 1px ${basketStore.accentHex}`,
                              }
                            : {
                                borderColor: '#ECE7DC',
                                backgroundColor: '#FCFBF7',
                              }
                        }
                      >
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white border border-[#E6DFD1]"
                          style={{
                            color: isCodSelected
                              ? basketStore.accentHex
                              : '#646962',
                          }}
                        >
                          <Banknote className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#1F241F]">
                              {lang === 'kn'
                                ? 'ನಗದು ಪಾವತಿ (Cash on Delivery)'
                                : 'Cash on Delivery (COD)'}
                            </p>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                isCodSelected
                                  ? 'border-transparent text-white'
                                  : 'border-[#C9C2B4] bg-white'
                              }`}
                              style={
                                isCodSelected
                                  ? { backgroundColor: basketStore.accentHex }
                                  : undefined
                              }
                            >
                              {isCodSelected && (
                                <Check className="h-2.5 w-2.5" />
                              )}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#5F645E]">
                            {lang === 'kn'
                              ? 'ಆರ್ಡರ್ ತಲುಪಿದಾಗ ಅಥವಾ ಅಂಗಡಿಯಲ್ಲಿ ಪಿಕಪ್ ಮಾಡುವಾಗ ನಗದು ಪಾವತಿಸಿ'
                              : 'Pay when your order arrives or at the shop pickup counter'}
                          </p>
                        </div>
                      </button>
                    </div>

                    {/* ── UPI Panel (Shop-Configured UPI ID or Honest Unconfigured Block) ── */}
                    {paymentMethod === 'UPI' && (
                      <div className="space-y-3 rounded-xl border border-[#ECE7DC] bg-[#FCFBF7] p-3.5">
                        {hasMerchantUpi ? (
                          <div className="rounded-xl border border-[#E6DFD1] bg-white p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold text-[#1F241F]">
                                  {merchantDisplayName}
                                </p>
                                <p className="truncate font-mono text-[11px] text-[#555A54]">
                                  {merchantUpiId}
                                </p>
                              </div>
                              <span className="rounded-lg bg-[#EAF5EE] px-2.5 py-1 text-xs font-bold text-[#1E5C3E] tabular-nums shrink-0">
                                ₹{Number(summary.grandTotal).toFixed(2)}
                              </span>
                            </div>

                            <p className="text-[11px] leading-relaxed text-[#585D57]">
                              {deviceInfo.isMobile
                                ? 'Tap your UPI app below to place your order and launch that app directly with the shop UPI ID and exact order amount pre-filled.'
                                : 'Select a UPI app or click "Pay with UPI" below to create your order and scan the live QR code with the exact total pre-filled.'}
                            </p>

                            <div className="grid grid-cols-2 gap-1.5">
                              {UPI_APP_OPTIONS.map((opt) => {
                                const selected = upiChannel === opt.id;
                                const isLaunchingThis =
                                  submitting && launchingUpiChannel === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    disabled={!liveStatus.isOpen || submitting}
                                    data-testid={`checkout-upi-app-${opt.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                                    onClick={() => {
                                      setUpiChannel(opt.id);
                                      void executeCheckout('UPI', opt.id);
                                    }}
                                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl border bg-white px-2.5 py-2 text-[11px] font-semibold transition-all hover:bg-[#EAF5EE] disabled:opacity-55 cursor-pointer ${
                                      opt.id === 'Other UPI Apps'
                                        ? 'col-span-2'
                                        : ''
                                    }`}
                                    style={
                                      selected
                                        ? {
                                            borderColor: basketStore.accentHex,
                                            boxShadow: `0 0 0 1px ${basketStore.accentHex}`,
                                            color: '#1F241F',
                                          }
                                        : {
                                            borderColor: '#E5DFD3',
                                            color: '#3C413B',
                                          }
                                    }
                                  >
                                    {isLaunchingThis ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#236B48]" />
                                    ) : (
                                      <span
                                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[8.5px] font-bold"
                                        style={{
                                          backgroundColor: opt.badgeBg,
                                          color: opt.badgeFg,
                                        }}
                                      >
                                        {opt.badgeText}
                                      </span>
                                    )}
                                    <span>
                                      {isLaunchingThis
                                        ? `Opening ${opt.labelEn}...`
                                        : lang === 'kn'
                                          ? opt.labelKn
                                          : opt.labelEn}
                                    </span>
                                    <ExternalLink className="h-3 w-3 text-[#6B7069]" />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          /* Honest Unconfigured Merchant UPI Notice (Never invents a fake UPI ID) */
                          <div
                            data-testid="shop-upi-not-configured"
                            className="rounded-xl border border-[#EED9B7] bg-[#FEF7E8] p-3 text-[11px] leading-relaxed text-[#7E520B]"
                          >
                            <p className="font-semibold text-[#664106]">
                              This shop has not set up UPI yet
                            </p>
                            <p className="mt-1">
                              {hasInvalidMerchantUpi
                                ? `${basketStore.nameEn} has an invalid UPI ID (VPA) saved (${merchantUpiId}). Please switch to Cash on Delivery (COD) below.`
                                : `${basketStore.nameEn} has not saved a UPI ID yet. Switch to Cash on Delivery (COD) below to place your order now.`}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentMethod('COD');
                                setFormError(null);
                              }}
                              className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#236B48] px-3 py-1.5 text-[11px] font-semibold text-white hover:opacity-95 cursor-pointer"
                            >
                              <Banknote className="h-3.5 w-3.5" />
                              <span>
                                {lang === 'kn'
                                  ? 'Cash on Delivery ಆಯ್ಕೆಮಾಡಿ'
                                  : 'Switch to Cash on Delivery'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* COD Helpful Confirmation Note */}
                    {isCodSelected && (
                      <div className="rounded-xl border border-[#CEE6D7] bg-[#F4FAF6] px-3 py-2.5 text-[11px] leading-snug text-[#1E5C3E]">
                        {lang === 'kn'
                          ? 'ನಗದು ಆರ್ಡರ್ ತಕ್ಷಣವೇ ದೃಢಪಡುತ್ತದೆ. ಆರ್ಡರ್ ತಲುಪಿದಾಗ ಅಥವಾ ಅಂಗಡಿ ಕೌಂಟರ್‌ನಲ್ಲಿ ನಗದು ಪಾವತಿಸಿ.'
                          : 'Your COD order confirms immediately without online payment. Pay cash at delivery or shop pickup counter.'}
                      </div>
                    )}

                    {/* Customer Contact Inputs */}
                    <div className="space-y-2 pt-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#666B64]">
                        {lang === 'kn' ? 'ಸಂಪರ್ಕ ವಿವರ' : 'Contact Details'}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          maxLength={100}
                          placeholder={lang === 'kn' ? 'ನಿಮ್ಮ ಹೆಸರು' : 'Your name'}
                          className="rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] px-3 py-2 text-xs text-[#1F241F] focus:border-[#236B48] focus:outline-none"
                        />
                        <input
                          type="tel"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          maxLength={24}
                          placeholder={
                            lang === 'kn' ? 'ಮೊಬೈಲ್ ಸಂಖ್ಯೆ' : 'Mobile number'
                          }
                          className="rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] px-3 py-2 text-xs text-[#1F241F] focus:border-[#236B48] focus:outline-none tabular-nums"
                        />
                      </div>

                      {effectiveFulfilmentMode !== 'self-pickup' && (
                        <input
                          type="text"
                          value={customerAddress}
                          onChange={(e) => setCustomerAddress(e.target.value)}
                          maxLength={240}
                          placeholder={
                            lang === 'kn'
                              ? 'ಮನೆ ವಿಳಾಸ'
                              : 'Neighborhood delivery address'
                          }
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] px-3 py-2 text-xs text-[#1F241F] focus:border-[#236B48] focus:outline-none"
                        />
                      )}
                    </div>

                    {formError && (
                      <p className="rounded-lg border border-[#F2D4C8] bg-[#FDF0EB] px-3 py-2 text-xs font-medium text-[#B84A27]">
                        {formError}
                      </p>
                    )}
                  </form>
                </div>
              )}
            </div>

            {/* Sticky Drawer Checkout Footer */}
            {summary.totalCount > 0 && !lastOrder && (
              <div className="border-t border-[#ECE7DC] bg-white px-5 py-4">
                <div className="mb-3 space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between text-[#5F645E]">
                    <span>{lang === 'kn' ? 'ಉಪ-ಒಟ್ಟು' : 'Items Subtotal'}</span>
                    <span>₹{formatExactInr(summary.subtotal)}</span>
                  </div>
                  {summary.discount > 0 && (
                    <div className="flex justify-between font-semibold text-[#236B48]">
                      <span>
                        {lang === 'kn' ? 'ಅಂಗಡಿ ರಿಯಾಯಿತಿ' : 'Basket Discount'}
                      </span>
                      <span>− ₹{formatExactInr(summary.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-[#5F645E]">
                    <span>
                      {lang === 'kn' ? 'ವಿತರಣಾ ಶುಲ್ಕ' : 'Fulfilment Fee'}
                    </span>
                    <span>
                      {summary.deliveryFee === 0
                        ? lang === 'kn'
                          ? 'ಉಚಿತ'
                          : 'Free'
                        : `₹${formatExactInr(summary.deliveryFee)}`}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#5F645E]">
                    <span>
                      {lang === 'kn' ? 'ತೆರಿಗೆ (GST ಒಳಗೊಂಡಿದೆ)' : 'Taxes (GST incl.)'}
                    </span>
                    <span>₹{formatExactInr(summary.taxAmount)}</span>
                  </div>
                  <div className="flex justify-between border-t border-[#F0EBE1] pt-2 text-sm font-bold text-[#1F241F]">
                    <span>
                      {lang === 'kn' ? 'ಪಾವತಿಸಬೇಕಾದ ಮೊತ್ತ' : 'Total Payable'}
                    </span>
                    <span>₹{formatExactInr(summary.grandTotal)}</span>
                  </div>
                </div>

                <button
                  type="submit"
                  form="kirana-checkout-form"
                  data-testid={
                    paymentMethod === 'UPI' ? 'pay-with-upi-btn' : 'place-cod-order-btn'
                  }
                  disabled={
                    !liveStatus.isOpen ||
                    submitting ||
                    (paymentMethod === 'UPI' && !hasMerchantUpi) ||
                    (scheduleType === 'scheduled' && !scheduledSlot)
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer"
                  style={{
                    backgroundColor: !liveStatus.isOpen
                      ? '#9E3C1D'
                      : basketStore.accentHex,
                  }}
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {!liveStatus.isOpen
                      ? lang === 'kn'
                        ? 'ಅಂಗಡಿ ಮುಚ್ಚಿದೆ • ಆರ್ಡರ್ ಲಭ್ಯವಿಲ್ಲ'
                        : 'Shop Closed • Ordering Disabled'
                      : submitting
                        ? paymentMethod === 'UPI'
                          ? 'Creating Pending Payment Order...'
                          : lang === 'kn'
                            ? 'COD ಆರ್ಡರ್ ದೃಢೀಕರಿಸಲಾಗುತ್ತಿದೆ...'
                            : 'Confirming COD Order...'
                        : paymentMethod === 'UPI'
                          ? !hasMerchantUpi
                            ? 'This shop has not set up UPI yet'
                            : lang === 'kn'
                              ? `UPI ಮೂಲಕ ಪಾವತಿಸಿ • ₹${Number(summary.grandTotal).toFixed(2)}`
                              : `Pay with UPI • ₹${Number(summary.grandTotal).toFixed(2)}`
                          : lang === 'kn'
                            ? `COD ಆರ್ಡರ್ ದೃಢೀಕರಿಸಿ • ₹${formatExactInr(summary.grandTotal)}`
                            : `Place COD Order • ₹${formatExactInr(summary.grandTotal)}`}
                  </span>
                  {liveStatus.isOpen &&
                    !submitting &&
                    !(paymentMethod === 'UPI' && !hasMerchantUpi) && (
                      <ArrowRight className="h-4 w-4" />
                    )}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
};
