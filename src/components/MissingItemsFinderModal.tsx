import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MapPin,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBasket,
  Sparkles,
  Store,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { StoreId, StoreInfo } from '../data/stores';
import { CartItem, Language, ShopOwnershipDoc } from '../types';
import {
  buildGlobalCatalogAcrossShops,
  evaluateSingleShopFulfilment,
  GlobalCatalogProduct,
  mergeRequiredBasketItems,
  ShopFulfilmentEvaluation,
  ShopInventoryMap,
} from '../utils/smartBasketMatcher';
import { formatBaseQty, formatPricePerUnit } from '../utils/unitMath';
import { searchProductsByIdentity } from '../utils/productSearch';
import { revalidateBasketForShopOnServer } from '../services/kiranaDb';
import { ProductImage } from './ProductImage';

interface MissingItemsFinderModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  activeStore: StoreInfo;
  stores: StoreInfo[];
  allShopsInventory: Partial<Record<StoreId, ShopInventoryMap>>;
  shopOwnerships: Partial<Record<StoreId, ShopOwnershipDoc>>;
  storeDistances: Record<StoreId, number>;
  hasConfirmedLocation: boolean;
  cart: CartItem[];
  missingItems: CartItem[];
  onUpdateMissingItemQty: (productId: string, nextQty: number) => void;
  onUpdateOriginalCartQty: (productId: string, deltaBaseQty: number) => void;
  onClearMissingItems: () => void;
  onConfirmTransferBasket: (
    targetStoreId: StoreId,
    combinedItems: CartItem[],
    shopNameEn: string,
    shopNameKn: string
  ) => void;
  initialTab?: 'catalog' | 'match';
}

export const MissingItemsFinderModal: React.FC<MissingItemsFinderModalProps> = ({
  isOpen,
  onClose,
  lang,
  activeStore,
  stores,
  allShopsInventory,
  shopOwnerships,
  storeDistances,
  hasConfirmedLocation,
  cart,
  missingItems,
  onUpdateMissingItemQty,
  onUpdateOriginalCartQty,
  onClearMissingItems,
  onConfirmTransferBasket,
  initialTab = 'catalog',
}) => {
  const [activeTab, setActiveTab] = useState<'catalog' | 'match'>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedBrand, setSelectedBrand] = useState<string>('All');
  const [onlyMissingHere, setOnlyMissingHere] = useState(false);
  const [expandedShopId, setExpandedShopId] = useState<StoreId | null>(null);
  const [transferringShopId, setTransferringShopId] = useState<StoreId | null>(
    null
  );
  const [transferError, setTransferError] = useState<string | null>(null);

  const liveNow = useMemo(() => new Date(), [isOpen, activeTab, missingItems.length]);

  const globalCatalog = useMemo(
    () =>
      buildGlobalCatalogAcrossShops({
        stores,
        allShopsInventory,
        shopOwnerships,
        storeDistances,
        currentStoreId: activeStore.id,
        liveNow,
      }),
    [stores, allShopsInventory, shopOwnerships, storeDistances, activeStore.id, liveNow]
  );

  const globalProductMap = useMemo(() => {
    const map: Record<string, GlobalCatalogProduct> = {};
    for (const item of globalCatalog) {
      map[item.product.id] = item;
    }
    return map;
  }, [globalCatalog]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const g of globalCatalog) {
      if (g.product.category) set.add(g.product.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [globalCatalog]);

  const brands = useMemo(() => {
    const set = new Set<string>();
    for (const g of globalCatalog) {
      if (
        (selectedCategory === 'All' || g.product.category === selectedCategory) &&
        g.product.brandName?.trim()
      ) {
        set.add(g.product.brandName.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [globalCatalog, selectedCategory]);

  const filteredCatalog = useMemo(() => {
    let list = globalCatalog;
    if (onlyMissingHere) {
      list = list.filter((g) => !g.availableAtCurrentShop);
    }
    if (selectedCategory !== 'All') {
      list = list.filter((g) => g.product.category === selectedCategory);
    }
    if (selectedBrand !== 'All') {
      list = list.filter(
        (g) => (g.product.brandName?.trim() ?? '') === selectedBrand
      );
    }
    if (searchQuery.trim()) {
      const matchedProducts = searchProductsByIdentity(
        list.map((g) => g.product),
        searchQuery
      );
      const matchedIds = new Set(matchedProducts.map((p) => p.id));
      list = list.filter((g) => matchedIds.has(g.product.id));
    }
    return list;
  }, [
    globalCatalog,
    onlyMissingHere,
    selectedCategory,
    selectedBrand,
    searchQuery,
  ]);

  const requiredItems = useMemo(
    () => mergeRequiredBasketItems(cart, missingItems),
    [cart, missingItems]
  );

  const matchSummary = useMemo(
    () =>
      evaluateSingleShopFulfilment({
        requiredItems,
        stores,
        allShopsInventory,
        shopOwnerships,
        storeDistances,
        globalProductMap,
        liveNow,
      }),
    [
      requiredItems,
      stores,
      allShopsInventory,
      shopOwnerships,
      storeDistances,
      globalProductMap,
      liveNow,
    ]
  );

  if (!isOpen) return null;

  const getMissingQty = (productId: string) =>
    missingItems.find((m) => m.productId === productId)?.quantity ?? 0;

  const getCartQty = (productId: string) =>
    cart.find((c) => c.productId === productId)?.quantity ?? 0;

  const handleTransferToShop = async (evaluation: ShopFulfilmentEvaluation) => {
    if (!evaluation.isOpen || !evaluation.canFulfilAll) return;
    setTransferError(null);
    setTransferringShopId(evaluation.store.id);

    const payloadItems = requiredItems.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
    }));

    try {
      const check = await revalidateBasketForShopOnServer(
        evaluation.store.id,
        payloadItems
      );
      if (!check.ok) {
        setTransferError(
          check.error ||
            `Live stock check failed at ${evaluation.store.nameEn}. Your original basket was preserved safely.`
        );
        setTransferringShopId(null);
        return;
      }

      onConfirmTransferBasket(
        evaluation.store.id,
        payloadItems,
        evaluation.store.nameEn,
        evaluation.store.nameKn
      );
      setTransferringShopId(null);
      onClose();
    } catch {
      setTransferError(
        'Could not verify live stock with the server. Your original basket was preserved safely.'
      );
      setTransferringShopId(null);
    }
  };

  const handleRemoveRequiredItem = (productId: string) => {
    const inMissing = getMissingQty(productId);
    if (inMissing > 0) {
      onUpdateMissingItemQty(productId, 0);
    }
    const inCart = getCartQty(productId);
    if (inCart > 0) {
      onUpdateOriginalCartQty(productId, -inCart);
    }
  };

  const handleAdjustRequiredItem = (productId: string, delta: number) => {
    const inMissing = getMissingQty(productId);
    const inCart = getCartQty(productId);
    if (inMissing > 0) {
      onUpdateMissingItemQty(productId, Math.max(0, inMissing + delta));
    } else if (inCart > 0) {
      onUpdateOriginalCartQty(productId, delta);
    }
  };

  const renderShopCard = (
    evaluation: ShopFulfilmentEvaluation,
    isBestRecommended: boolean
  ) => {
    const isExpanded =
      expandedShopId === evaluation.store.id || isBestRecommended;
    const isTransferring = transferringShopId === evaluation.store.id;
    const isCurrentShop = evaluation.store.id === activeStore.id;

    return (
      <div
        key={evaluation.store.id}
        className={`rounded-2xl border p-4 transition-all ${
          isBestRecommended
            ? 'border-[#236B48] bg-[#F4FAF6] shadow-[0_8px_22px_-14px_rgba(35,107,72,0.35)]'
            : evaluation.canFulfilAll && evaluation.isOpen
              ? 'border-[#D5E6DC] bg-white'
              : 'border-[#ECE7DC] bg-white'
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {isBestRecommended && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#236B48] px-2.5 py-0.5 text-[10.5px] font-bold text-white">
                  <Sparkles className="h-3 w-3" />
                  {lang === 'kn' ? 'ಅತ್ಯುತ್ತಮ ಏಕ-ಅಂಗಡಿ ಆಯ್ಕೆ' : 'Best Single-Shop Match'}
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                  evaluation.isOpen
                    ? 'border border-[#CBE5D6] bg-[#EAF5EE] text-[#236B48]'
                    : 'border border-[#F2D4C8] bg-[#FDF0EB] text-[#B84A27]'
                }`}
              >
                <Clock className="h-3 w-3" />
                {evaluation.isOpen
                  ? lang === 'kn'
                    ? 'ತೆರೆದಿದೆ'
                    : 'OPEN'
                  : lang === 'kn'
                    ? 'ಮುಚ್ಚಿದೆ'
                    : 'CLOSED'}
              </span>
              {isCurrentShop && (
                <span className="rounded-full bg-[#F2EDE3] px-2 py-0.5 text-[10px] font-semibold text-[#5F645E]">
                  {lang === 'kn' ? 'ಪ್ರಸ್ತುತ ಅಂಗಡಿ' : 'Current Shop'}
                </span>
              )}
            </div>

            <h4 className="font-display mt-1.5 text-base font-semibold text-[#1F241F]">
              {lang === 'kn' ? evaluation.store.nameKn : evaluation.store.nameEn}
            </h4>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5F645E]">
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-[#236B48]" />
                {evaluation.store.areaEn}
                {hasConfirmedLocation && (
                  <strong className="ml-1 text-[#1F241F] tabular-nums">
                    ({evaluation.distanceKm} km)
                  </strong>
                )}
              </span>
              <span
                className={`font-semibold tabular-nums ${
                  evaluation.canFulfilAll ? 'text-[#236B48]' : 'text-[#9A6112]'
                }`}
              >
                {evaluation.matchedCount}/{evaluation.totalRequiredCount}{' '}
                {lang === 'kn' ? 'ವಸ್ತುಗಳು ಲಭ್ಯ' : 'items available'}
              </span>
            </div>
          </div>

          <div className="flex flex-row items-center justify-between gap-3 sm:flex-col sm:items-end shrink-0">
            <div className="text-left sm:text-right">
              <p className="text-[10.5px] font-medium uppercase tracking-wide text-[#6F756E]">
                {evaluation.canFulfilAll
                  ? lang === 'kn'
                    ? 'ಸಂಪೂರ್ಣ ಬುಟ್ಟಿ ಬೆಲೆ'
                    : 'Complete Basket Total'
                  : lang === 'kn'
                    ? 'ಲಭ್ಯವಿರುವ ವಸ್ತುಗಳ ಬೆಲೆ'
                    : 'Available Items Subtotal'}
              </p>
              <p className="text-lg font-bold text-[#1F241F] tabular-nums">
                ₹{evaluation.totalBasketPrice.toFixed(2).replace(/\.00$/, '')}
              </p>
            </div>

            {evaluation.canFulfilAll && evaluation.isOpen ? (
              <button
                type="button"
                disabled={Boolean(transferringShopId)}
                onClick={() => void handleTransferToShop(evaluation)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#236B48] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1B5539] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {isTransferring ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>
                      {lang === 'kn' ? 'ಸ್ಟಾಕ್ ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ...' : 'Verifying Live Stock...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Store className="h-3.5 w-3.5" />
                    <span>
                      {lang === 'kn'
                        ? 'ಸಂಪೂರ್ಣ ಬುಟ್ಟಿಯನ್ನು ವರ್ಗಾಯಿಸಿ'
                        : 'Transfer Entire Basket'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            ) : !evaluation.isOpen ? (
              <span className="rounded-xl border border-[#F2D4C8] bg-[#FDF0EB] px-3 py-2 text-[11px] font-semibold text-[#9E3C1D]">
                {lang === 'kn' ? 'ಅಂಗಡಿ ಮುಚ್ಚಿದೆ' : 'Closed Right Now'}
              </span>
            ) : (
              <span className="rounded-xl border border-[#F3DFB4] bg-[#FEF9EE] px-3 py-2 text-[11px] font-semibold text-[#8E5611]">
                {lang === 'kn'
                  ? `${evaluation.missingOrShortItems.length} ವಸ್ತು ಕೊರತೆ`
                  : `${evaluation.missingOrShortItems.length} item${
                      evaluation.missingOrShortItems.length > 1 ? 's' : ''
                    } unavailable`}
              </span>
            )}
          </div>
        </div>

        {/* Toggle Item-by-Item Stock & Price Breakdown */}
        <div className="mt-3 border-t border-[#EAE5DA] pt-2.5">
          <button
            type="button"
            onClick={() =>
              setExpandedShopId((prev) =>
                prev === evaluation.store.id ? null : evaluation.store.id
              )
            }
            className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#236B48] hover:underline cursor-pointer"
          >
            {isExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span>
              {isExpanded
                ? lang === 'kn'
                  ? 'ವಸ್ತುಗಳ ವಿವರ ಮುಚ್ಚಿ'
                  : 'Hide shop-specific prices & stock'
                : lang === 'kn'
                  ? 'ವಸ್ತುಗಳ ಬೆಲೆ ಮತ್ತು ಸ್ಟಾಕ್ ನೋಡಿ'
                  : 'Inspect shop-specific prices & stock'}
            </span>
          </button>

          {isExpanded && (
            <ul className="mt-2.5 divide-y divide-[#F0EBE1] rounded-xl border border-[#EAE5DA] bg-white">
              {evaluation.itemBreakdown.map((item) => {
                const name = item.product
                  ? lang === 'kn'
                    ? item.product.nameKn
                    : item.product.nameEn
                  : item.productId;
                const reqLabel = item.unitConfig
                  ? formatBaseQty(item.requiredQty, item.unitConfig, lang)
                  : String(item.requiredQty);
                const availLabel = item.unitConfig
                  ? formatBaseQty(item.availableQty, item.unitConfig, lang)
                  : String(item.availableQty);

                return (
                  <li
                    key={item.productId}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-[#1F241F]">
                        {name}{' '}
                        <span className="font-normal text-[#666B64]">
                          ({reqLabel})
                        </span>
                      </p>
                      <p className="text-[11px] text-[#6F756E]">
                        {item.status === 'sufficient'
                          ? `In stock (${availLabel} available)`
                          : item.status === 'insufficient'
                            ? `Only ${availLabel} available — need ${reqLabel}`
                            : 'Out of stock at this shop'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.status === 'sufficient' ? (
                        <span className="inline-flex items-center gap-1 font-bold text-[#1F241F] tabular-nums">
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#236B48]" />₹
                          {item.lineTotal}
                        </span>
                      ) : (
                        <>
                          <span className="rounded-full bg-[#FDF0EB] px-2 py-0.5 text-[10px] font-bold text-[#B84A27]">
                            {item.status === 'insufficient'
                              ? 'Low Stock'
                              : 'Unavailable'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveRequiredItem(item.productId)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#ECE7DC] bg-[#FCFBF7] px-2 py-1 text-[10.5px] font-semibold text-[#5F645E] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                            title="Remove this item from required basket"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Remove</span>
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Find Missing Products Across Registered Shops"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F241F]/50 p-3 backdrop-blur-[2px] sm:p-5"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[#E5DFD3] bg-[#FCFBF7] shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#ECE7DC] bg-[#F8F5EE] px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF5EE] px-2.5 py-0.5 text-[10.5px] font-bold text-[#236B48]">
                <ShieldCheck className="h-3 w-3" />
                {lang === 'kn'
                  ? 'ಒಂದು ಬುಟ್ಟಿ · ಒಂದು ಅಂಗಡಿ · ಒಂದು ಆರ್ಡರ್'
                  : '1 Complete Basket · 1 Shop · 1 Order (Never Split)'}
              </span>
            </div>
            <h2 className="font-display mt-1.5 text-lg font-semibold text-[#1F241F] sm:text-xl">
              {lang === 'kn'
                ? 'ಈ ಅಂಗಡಿಯಲ್ಲಿ ಲಭ್ಯವಿಲ್ಲದ ವಸ್ತುಗಳು ಬೇಕೇ?'
                : 'Find Missing Products & Match One Complete Shop'}
            </h2>
            <p className="mt-0.5 text-xs text-[#5F645E]">
              {lang === 'kn'
                ? 'ಎಲ್ಲಾ ನೋಂದಾಯಿತ ಕಿರಾಣಾಸೇತು ಅಂಗಡಿಗಳಿಂದ ಬೇಕಾದ ವಸ್ತುಗಳನ್ನು ಆಯ್ಕೆಮಾಡಿ — ನಿಮ್ಮ ಸಂಪೂರ್ಣ ಬುಟ್ಟಿಯನ್ನು ಪೂರೈಸುವ ಹತ್ತಿರದ ತೆರೆದ ಅಂಗಡಿಯನ್ನು ನಾವು ಹುಡುಕುತ್ತೇವೆ.'
                : `Browse products across all ${stores.length} registered KiranaSetu shops. We combine your current cart (${cart.length}) + missing items (${missingItems.length}) to find ONE OPEN shop with everything in stock.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close missing items finder"
            className="rounded-xl p-2 text-[#5F645E] hover:bg-[#ECE7DC]/70 hover:text-[#1F241F] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-2 border-b border-[#ECE7DC] bg-white">
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`flex items-center justify-center gap-2 border-b-2 px-4 py-3 text-xs font-semibold transition-colors cursor-pointer sm:text-sm ${
              activeTab === 'catalog'
                ? 'border-[#236B48] bg-[#F4FAF6]/70 text-[#236B48]'
                : 'border-transparent text-[#5F645E] hover:text-[#1F241F]'
            }`}
          >
            <Search className="h-4 w-4" />
            <span>
              {lang === 'kn'
                ? `1. ಎಲ್ಲಾ ಅಂಗಡಿಗಳ ಉತ್ಪನ್ನಗಳು (${globalCatalog.length})`
                : `1. All Shops Catalog (${globalCatalog.length})`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTransferError(null);
              setActiveTab('match');
            }}
            className={`flex items-center justify-center gap-2 border-b-2 px-4 py-3 text-xs font-semibold transition-colors cursor-pointer sm:text-sm ${
              activeTab === 'match'
                ? 'border-[#236B48] bg-[#F4FAF6]/70 text-[#236B48]'
                : 'border-transparent text-[#5F645E] hover:text-[#1F241F]'
            }`}
          >
            <Store className="h-4 w-4" />
            <span>
              {lang === 'kn'
                ? `2. ಏಕ-ಅಂಗಡಿ ಹೊಂದಾಣಿಕೆ (${requiredItems.length} ವಸ್ತುಗಳು)`
                : `2. Match Single Shop (${requiredItems.length} item${
                    requiredItems.length === 1 ? '' : 's'
                  })`}
            </span>
            {matchSummary.completeOpenShops.length > 0 && requiredItems.length > 0 && (
              <span className="rounded-full bg-[#236B48] px-2 py-0.5 text-[10px] font-bold text-white">
                {matchSummary.completeOpenShops.length}
              </span>
            )}
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 soft-scroll">
          {activeTab === 'catalog' ? (
            <div className="space-y-4">
              {/* Search, Category & Brand Filter Bar */}
              <div className="rounded-2xl border border-[#ECE7DC] bg-white p-3.5 space-y-2.5">
                <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A7E77]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={
                        lang === 'kn'
                          ? 'ಎಲ್ಲಾ ಅಂಗಡಿಗಳಲ್ಲಿ ಹೆಸರು, ಬ್ರ್ಯಾಂಡ್ ಅಥವಾ ವಿಭಾಗ ಹುಡುಕಿ...'
                          : 'Search missing items by product name, brand, or category across ALL shops...'
                      }
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] py-2 pl-9 pr-8 text-xs text-[#1F241F] placeholder:text-[#8E938B] focus:border-[#236B48] focus:bg-white focus:outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7A7E77] hover:text-[#1F241F] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Tag className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C716A]" />
                      <select
                        value={selectedCategory}
                        onChange={(e) => {
                          setSelectedCategory(e.target.value);
                          setSelectedBrand('All');
                        }}
                        aria-label="Filter catalog by category"
                        className="max-w-[170px] rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] py-2 pl-8 pr-3 text-xs font-medium text-[#1F241F] focus:border-[#236B48] focus:outline-none"
                      >
                        <option value="All">All Categories</option>
                        {categories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    {brands.length > 0 && (
                      <div className="relative">
                        <Award className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C716A]" />
                        <select
                          value={selectedBrand}
                          onChange={(e) => setSelectedBrand(e.target.value)}
                          aria-label="Filter catalog by brand"
                          className="max-w-[165px] rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] py-2 pl-8 pr-3 text-xs font-medium text-[#1F241F] focus:border-[#236B48] focus:outline-none"
                        >
                          <option value="All">All Brands</option>
                          {brands.map((brand) => (
                            <option key={brand} value={brand}>
                              {brand}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] px-3 py-2 text-xs font-medium text-[#1F241F] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlyMissingHere}
                        onChange={(e) => setOnlyMissingHere(e.target.checked)}
                        className="accent-[#236B48]"
                      />
                      <span>
                        {lang === 'kn'
                          ? `${activeStore.nameKn} ನಲ್ಲಿಲ್ಲದವು ಮಾತ್ರ`
                          : `Only unavailable at ${activeStore.nameEn}`}
                      </span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Aggregated Multi-Shop Product Grid */}
              {filteredCatalog.length === 0 ? (
                <div className="rounded-2xl border border-[#ECE7DC] bg-white px-6 py-12 text-center">
                  <p className="font-display text-base font-semibold text-[#1F241F]">
                    No products matched your filters across registered shops.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategory('All');
                      setSelectedBrand('All');
                      setOnlyMissingHere(false);
                    }}
                    className="mt-3 rounded-xl border border-[#E5DFD3] bg-[#F8F5EE] px-4 py-2 text-xs font-semibold text-[#1F241F] hover:bg-[#EFEAE0] cursor-pointer"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredCatalog.map((item) => {
                    const { product, unitConfig, inStockOffers } = item;
                    const missingQty = getMissingQty(product.id);
                    const inCartQty = getCartQty(product.id);
                    const totalSelectedQty = Math.max(missingQty, inCartQty);
                    const priceText =
                      item.minPrice === item.maxPrice
                        ? formatPricePerUnit(item.minPrice, unitConfig, lang)
                        : `₹${item.minPrice}–₹${item.maxPrice}`;

                    return (
                      <article
                        key={product.id}
                        className={`flex flex-col justify-between rounded-2xl border bg-white p-3 transition-all ${
                          missingQty > 0
                            ? 'border-[#236B48] ring-1 ring-[#236B48]/20'
                            : 'border-[#ECE7DC]'
                        }`}
                      >
                        <div>
                          <div className="flex items-start gap-3">
                            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[#F0EBE1] bg-white p-1 flex items-center justify-center">
                              <ProductImage
                                src={product.image}
                                alt={product.nameEn}
                                className="h-full w-full object-contain"
                                fallbackIconClassName="h-6 w-6 text-[#9EA29A]"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-[#7A7E77]">
                                  {product.brandName?.trim() || product.category}
                                </span>
                                {!item.availableAtCurrentShop && (
                                  <span className="shrink-0 rounded-full bg-[#FDF0EB] px-2 py-0.5 text-[9.5px] font-bold text-[#B84A27]">
                                    Missing Here
                                  </span>
                                )}
                              </div>
                              <h3 className="mt-0.5 text-sm font-semibold leading-snug text-[#1F241F] line-clamp-2">
                                {lang === 'kn' ? product.nameKn : product.nameEn}
                              </h3>
                              <p className="mt-0.5 text-xs font-bold text-[#1F241F] tabular-nums">
                                {priceText}
                              </p>
                            </div>
                          </div>

                          {/* Shops Selling This Product */}
                          <div className="mt-2.5 flex flex-wrap items-center gap-1">
                            {inStockOffers.length > 0 ? (
                              <>
                                {inStockOffers.slice(0, 3).map((offer) => (
                                  <span
                                    key={offer.storeId}
                                    className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                      offer.isOpen
                                        ? 'bg-[#EAF5EE] text-[#1E5C3E]'
                                        : 'bg-[#F5F2EB] text-[#6C716A]'
                                    }`}
                                  >
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${
                                        offer.isOpen ? 'bg-[#236B48]' : 'bg-[#B84A27]'
                                      }`}
                                    />
                                    <span className="max-w-[115px] truncate">
                                      {offer.storeNameEn}
                                    </span>
                                    <span className="font-bold tabular-nums">
                                      ₹{offer.price}
                                    </span>
                                  </span>
                                ))}
                                {inStockOffers.length > 3 && (
                                  <span className="text-[10px] font-semibold text-[#5F645E]">
                                    +{inStockOffers.length - 3} more
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-[10.5px] font-semibold text-[#B84A27]">
                                Out of stock across all shops right now
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Add / Adjust in Temporary Required Basket */}
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#F2EDE3] pt-2.5">
                          {inCartQty > 0 && missingQty === 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#236B48]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              In cart ({formatBaseQty(inCartQty, unitConfig, lang)})
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#6F756E]">
                              {inStockOffers.length}{' '}
                              {inStockOffers.length === 1 ? 'shop' : 'shops'} in stock
                            </span>
                          )}

                          {inStockOffers.length === 0 ? (
                            <button
                              type="button"
                              disabled
                              className="rounded-lg border border-[#F2D4C8] bg-[#FDF0EB] px-2.5 py-1 text-[10.5px] font-bold text-[#B84A27] cursor-not-allowed"
                            >
                              OUT OF STOCK
                            </button>
                          ) : missingQty > 0 ? (
                            <div className="inline-flex items-center rounded-xl border border-[#236B48]/30 bg-[#EAF5EE] p-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateMissingItemQty(
                                    product.id,
                                    Math.max(0, missingQty - unitConfig.stepBaseQty)
                                  )
                                }
                                aria-label={`Decrease required quantity of ${product.nameEn}`}
                                className="flex h-6 w-6 items-center justify-center rounded-lg bg-white text-[#1F241F] hover:bg-[#F8F5EE] cursor-pointer"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="min-w-[44px] px-1 text-center text-[11px] font-bold text-[#236B48] tabular-nums">
                                {formatBaseQty(totalSelectedQty, unitConfig, lang)}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateMissingItemQty(
                                    product.id,
                                    missingQty + unitConfig.stepBaseQty
                                  )
                                }
                                aria-label={`Increase required quantity of ${product.nameEn}`}
                                className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#236B48] text-white hover:bg-[#1B5539] cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateMissingItemQty(
                                  product.id,
                                  Math.max(
                                    unitConfig.minOrderBaseQty,
                                    inCartQty || unitConfig.minOrderBaseQty
                                  )
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-xl border border-[#236B48]/30 bg-[#EAF5EE] px-3 py-1.5 text-[11px] font-semibold text-[#236B48] hover:bg-[#236B48] hover:text-white transition-colors cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>
                                {lang === 'kn' ? 'ಅಗತ್ಯಕ್ಕೆ ಸೇರಿಸಿ' : 'Add to Required'}
                              </span>
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* TAB 2: SMART SINGLE-SHOP MATCHING & BASKET TRANSFER */
            <div className="space-y-4">
              {/* Combined Required Basket Summary Strip (Editable if customer needs to adjust quantities) */}
              <div className="rounded-2xl border border-[#ECE7DC] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#1F241F]">
                      {lang === 'kn'
                        ? `ನಿಮ್ಮ ಒಟ್ಟು ಅಗತ್ಯ ಬುಟ್ಟಿ (${requiredItems.length} ವಸ್ತುಗಳು)`
                        : `Combined Required Basket (${requiredItems.length} item${
                            requiredItems.length === 1 ? '' : 's'
                          })`}
                    </h3>
                    <p className="text-[11px] text-[#5F645E]">
                      {lang === 'kn'
                        ? 'ಮೂಲ ಕಾರ್ಟ್ + ಹೊಸದಾಗಿ ಆಯ್ಕೆಮಾಡಿದ ವಸ್ತುಗಳು — ಒಂದೇ ತೆರೆದ ಅಂಗಡಿಯಲ್ಲಿ ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ.'
                        : 'Combines your original cart items + newly selected unavailable items to match ONE OPEN shop.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('catalog')}
                      className="rounded-xl border border-[#DCE6DF] bg-[#F4FAF6] px-3 py-1.5 text-xs font-semibold text-[#236B48] hover:bg-[#EAF5EE] cursor-pointer"
                    >
                      + Add More Items
                    </button>
                    {missingItems.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearMissingItems}
                        className="rounded-xl border border-[#ECE7DC] px-2.5 py-1.5 text-xs font-medium text-[#6C716A] hover:bg-[#F8F5EE] cursor-pointer"
                      >
                        Clear Missing
                      </button>
                    )}
                  </div>
                </div>

                {requiredItems.length === 0 ? (
                  <div className="mt-3 rounded-xl border border-dashed border-[#DFD8CA] bg-[#FCFBF7] px-4 py-6 text-center text-xs text-[#666B64]">
                    Add unavailable or needed items from Tab 1 to find the best single OPEN shop.
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {requiredItems.map((req) => {
                      const g = globalProductMap[req.productId];
                      const unitCfg = g?.unitConfig;
                      const label = g
                        ? lang === 'kn'
                          ? g.product.nameKn
                          : g.product.nameEn
                        : req.productId;
                      return (
                        <div
                          key={req.productId}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FCFBF7] px-2.5 py-1.5 text-xs"
                        >
                          <span className="max-w-[160px] truncate font-semibold text-[#1F241F]">
                            {label}
                          </span>
                          <span className="rounded bg-[#EAF5EE] px-1.5 py-0.5 text-[10px] font-bold text-[#236B48] tabular-nums">
                            {unitCfg
                              ? formatBaseQty(req.quantity, unitCfg, lang)
                              : req.quantity}
                          </span>
                          {unitCfg && (
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleAdjustRequiredItem(
                                    req.productId,
                                    -unitCfg.stepBaseQty
                                  )
                                }
                                className="rounded p-0.5 text-[#5F645E] hover:bg-[#ECE7DC] cursor-pointer"
                                aria-label={`Decrease ${label}`}
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleAdjustRequiredItem(
                                    req.productId,
                                    unitCfg.stepBaseQty
                                  )
                                }
                                className="rounded p-0.5 text-[#5F645E] hover:bg-[#ECE7DC] cursor-pointer"
                                aria-label={`Increase ${label}`}
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveRequiredItem(req.productId)}
                            className="rounded p-0.5 text-[#8E938B] hover:text-rose-700 cursor-pointer"
                            aria-label={`Remove ${label}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {transferError && (
                <div className="flex items-start gap-2 rounded-2xl border border-[#F2D4C8] bg-[#FDF0EB] p-3.5 text-xs text-[#9E3C1D]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{transferError}</span>
                </div>
              )}

              {/* Matching Results */}
              {requiredItems.length > 0 && (
                <>
                  {matchSummary.bestCompleteOpenShop ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#236B48]">
                        <PackageCheck className="h-4 w-4" />
                        <span>
                          {lang === 'kn'
                            ? `${matchSummary.completeOpenShops.length} ತೆರೆದ ಅಂಗಡಿ(ಗಳು) ನಿಮ್ಮ ಸಂಪೂರ್ಣ ಬುಟ್ಟಿಯನ್ನು ಪೂರೈಸಬಲ್ಲವು:`
                            : `${matchSummary.completeOpenShops.length} OPEN shop${
                                matchSummary.completeOpenShops.length > 1 ? 's' : ''
                              } can fulfil 100% of your basket — sorted by nearest distance:`}
                        </span>
                      </div>
                      {matchSummary.completeOpenShops.map((ev, idx) =>
                        renderShopCard(ev, idx === 0)
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="rounded-2xl border border-[#F3DFB4] bg-[#FEF9EE] p-4 text-xs text-[#7D4E10]">
                        <p className="font-semibold text-sm text-[#5E3A0A]">
                          {lang === 'kn'
                            ? 'ಪ್ರಸ್ತುತ ಯಾವುದೇ ಒಂದು ತೆರೆದ ಅಂಗಡಿಯಲ್ಲಿ ಎಲ್ಲಾ ವಸ್ತುಗಳು ಒಟ್ಟಿಗೆ ಲಭ್ಯವಿಲ್ಲ'
                            : 'No single OPEN shop currently has all required items in sufficient quantity'}
                        </p>
                        <p className="mt-1 leading-relaxed">
                          {lang === 'kn'
                            ? 'ಕಿರಾಣಾಸೇತು ಎಂದಿಗೂ ಒಂದು ಆರ್ಡರ್ ಅನ್ನು ಬೇರೆ ಬೇರೆ ಅಂಗಡಿಗಳಿಗೆ ವಿಭಜಿಸುವುದಿಲ್ಲ. ಕೆಳಗಿನ ಅತಿ ಹೆಚ್ಚು ವಸ್ತುಗಳನ್ನು ಹೊಂದಿರುವ ಹತ್ತಿರದ ಅಂಗಡಿಗಳನ್ನು ನೋಡಿ ಮತ್ತು ನಿಮ್ಮ ಬುಟ್ಟಿಯನ್ನು ಸರಿಹೊಂದಿಸಿ.'
                            : 'KiranaSetu never splits an order across multiple shops. Below are the closest OPEN shops with the highest availability — adjust quantities or remove unavailable items above to unlock instant single-shop transfer.'}
                        </p>
                      </div>

                      {matchSummary.partialOpenShops.length > 0 && (
                        <div className="space-y-3">
                          <h4 className="text-xs font-bold uppercase tracking-wide text-[#5F645E]">
                            Closest OPEN Shops With Highest Availability
                          </h4>
                          {matchSummary.partialOpenShops
                            .slice(0, 5)
                            .map((ev) => renderShopCard(ev, false))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Also show other shops (closed or lower partial) below if any */}
                  {matchSummary.evaluations.filter(
                    (e) =>
                      !matchSummary.completeOpenShops.includes(e) &&
                      (matchSummary.bestCompleteOpenShop
                        ? e.canFulfilAll || e.matchedCount > 0
                        : !matchSummary.partialOpenShops.slice(0, 5).includes(e) &&
                          e.matchedCount > 0)
                  ).length > 0 && (
                    <div className="space-y-2.5 pt-2">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-[#7A7E77]">
                        Other Registered Nearby Shops
                      </h4>
                      {matchSummary.evaluations
                        .filter(
                          (e) =>
                            !matchSummary.completeOpenShops.includes(e) &&
                            (matchSummary.bestCompleteOpenShop
                              ? e.canFulfilAll || e.matchedCount > 0
                              : !matchSummary.partialOpenShops
                                  .slice(0, 5)
                                  .includes(e) && e.matchedCount > 0)
                        )
                        .slice(0, 4)
                        .map((ev) => renderShopCard(ev, false))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Sticky Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ECE7DC] bg-[#F8F5EE] px-5 py-3.5">
          <div className="flex items-center gap-2 text-xs text-[#4E5650]">
            <ShoppingBasket className="h-4 w-4 text-[#236B48]" />
            <span>
              Original Cart: <strong>{cart.length}</strong> · Selected Missing:{' '}
              <strong>{missingItems.length}</strong> · Combined:{' '}
              <strong>{requiredItems.length}</strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'catalog' ? (
              <button
                type="button"
                disabled={requiredItems.length === 0}
                onClick={() => {
                  setTransferError(null);
                  setActiveTab('match');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#236B48] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1B5539] disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {lang === 'kn'
                    ? `ಉತ್ತಮ ಏಕ ಅಂಗಡಿ ಹುಡುಕಿ (${requiredItems.length})`
                    : `Find Best Single Shop (${requiredItems.length})`}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[#DFD8CA] bg-white px-4 py-2 text-xs font-semibold text-[#1F241F] hover:bg-[#F4F1E8] cursor-pointer"
              >
                {lang === 'kn' ? 'ಮುಚ್ಚಿ' : 'Keep Current Basket'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
