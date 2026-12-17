import {
  hasValidProductPrice,
  isCustomerVisibleProduct,
  Product,
} from '../data/products';
import { StoreId, StoreInfo } from '../data/stores';
import {
  CartItem,
  ProductUnitConfig,
  ShopInventoryRecord,
  ShopOwnershipDoc,
} from '../types';
import { buildShopCatalog } from '../services/kiranaDb';
import { evaluateLiveShopStatus } from './shopHours';
import {
  computeLinePrice,
  resolveStockBaseQty,
  resolveUnitConfig,
} from './unitMath';

export type ShopInventoryMap = Record<string, ShopInventoryRecord>;

export interface ShopProductOffer {
  storeId: StoreId;
  storeNameEn: string;
  storeNameKn: string;
  price: number;
  stockBaseQty: number;
  isOpen: boolean;
  distanceKm: number;
  unitConfig: ProductUnitConfig;
}

export interface GlobalCatalogProduct {
  product: Product;
  unitConfig: ProductUnitConfig;
  minPrice: number;
  maxPrice: number;
  inStockOffers: ShopProductOffer[];
  allOffers: ShopProductOffer[];
  availableAtCurrentShop: boolean;
  currentShopStockQty: number;
}

export interface RequiredBasketItem {
  productId: string;
  quantity: number;
  source: 'cart' | 'missing' | 'both';
}

export interface ShopItemFulfilmentDetail {
  productId: string;
  product: Product | null;
  requiredQty: number;
  availableQty: number;
  unitPrice: number;
  lineTotal: number;
  unitConfig: ProductUnitConfig | null;
  status: 'sufficient' | 'insufficient' | 'out-of-stock';
  source: 'cart' | 'missing' | 'both';
}

export interface ShopFulfilmentEvaluation {
  store: StoreInfo;
  isOpen: boolean;
  statusReasonEn: string;
  statusReasonKn: string;
  distanceKm: number;
  matchedCount: number;
  totalRequiredCount: number;
  canFulfilAll: boolean;
  totalBasketPrice: number;
  itemBreakdown: ShopItemFulfilmentDetail[];
  missingOrShortItems: ShopItemFulfilmentDetail[];
}

export interface SmartBasketMatchSummary {
  evaluations: ShopFulfilmentEvaluation[];
  completeOpenShops: ShopFulfilmentEvaluation[];
  bestCompleteOpenShop: ShopFulfilmentEvaluation | null;
  partialOpenShops: ShopFulfilmentEvaluation[];
}

/**
 * Aggregates the complete customer-visible product catalog across ALL registered KiranaSetu shops,
 * preserving original product images, brand/category metadata, real shop-specific prices, and stock.
 */
export function buildGlobalCatalogAcrossShops(params: {
  stores: StoreInfo[];
  allShopsInventory: Partial<Record<StoreId, ShopInventoryMap>>;
  shopOwnerships: Partial<Record<StoreId, ShopOwnershipDoc>>;
  storeDistances: Record<StoreId, number>;
  currentStoreId: StoreId;
  liveNow?: Date;
}): GlobalCatalogProduct[] {
  const {
    stores,
    allShopsInventory,
    shopOwnerships,
    storeDistances,
    currentStoreId,
    liveNow = new Date(),
  } = params;

  const grouped = new Map<
    string,
    {
      product: Product;
      unitConfig: ProductUnitConfig;
      offers: ShopProductOffer[];
      currentShopStockQty: number;
      availableAtCurrentShop: boolean;
    }
  >();

  for (const store of stores) {
    const invMap = allShopsInventory[store.id] ?? {};
    const catalog = buildShopCatalog(store.id, invMap);
    const liveStatus = evaluateLiveShopStatus(
      store,
      shopOwnerships[store.id],
      liveNow
    );
    const distKm = storeDistances[store.id] ?? 0;

    for (const prod of catalog) {
      if (!isCustomerVisibleProduct(prod)) continue;
      const inv = invMap[prod.id];
      const unitConfig = resolveUnitConfig(prod, inv);
      const stockBaseQty = resolveStockBaseQty(prod, store.id, inv);
      const validPrice = hasValidProductPrice(prod);
      const isAvail = validPrice && stockBaseQty >= unitConfig.minOrderBaseQty;

      const offer: ShopProductOffer = {
        storeId: store.id,
        storeNameEn: store.nameEn,
        storeNameKn: store.nameKn,
        price: validPrice ? prod.price : 0,
        stockBaseQty,
        isOpen: liveStatus.isOpen,
        distanceKm: distKm,
        unitConfig,
      };

      const existing = grouped.get(prod.id);
      if (!existing) {
        grouped.set(prod.id, {
          product: prod,
          unitConfig,
          offers: [offer],
          currentShopStockQty: store.id === currentStoreId ? stockBaseQty : 0,
          availableAtCurrentShop: store.id === currentStoreId ? isAvail : false,
        });
      } else {
        existing.offers.push(offer);
        // Prefer a product snapshot that has an image and valid price
        if (
          (!existing.product.image && prod.image) ||
          (!hasValidProductPrice(existing.product) && validPrice)
        ) {
          existing.product = prod;
          existing.unitConfig = unitConfig;
        }
        if (store.id === currentStoreId) {
          existing.currentShopStockQty = stockBaseQty;
          existing.availableAtCurrentShop = isAvail;
        }
      }
    }
  }

  const results: GlobalCatalogProduct[] = [];
  for (const entry of grouped.values()) {
    const sortedOffers = [...entry.offers].sort((a, b) => {
      if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
      return a.distanceKm - b.distanceKm;
    });
    const inStockOffers = sortedOffers.filter(
      (o) => o.price > 0 && o.stockBaseQty >= o.unitConfig.minOrderBaseQty
    );
    const pricedOffers = inStockOffers.length > 0
      ? inStockOffers
      : sortedOffers.filter((o) => o.price > 0);
    if (pricedOffers.length === 0) continue;

    const prices = pricedOffers.map((o) => o.price);
    results.push({
      product: entry.product,
      unitConfig: entry.unitConfig,
      minPrice: Math.min(...prices),
      maxPrice: Math.max(...prices),
      inStockOffers,
      allOffers: sortedOffers,
      availableAtCurrentShop: entry.availableAtCurrentShop,
      currentShopStockQty: entry.currentShopStockQty,
    });
  }

  return results.sort((a, b) => {
    // Surface items unavailable at current shop first, then items with more in-stock shops, then alphabetical
    if (a.availableAtCurrentShop !== b.availableAtCurrentShop) {
      return a.availableAtCurrentShop ? 1 : -1;
    }
    if ((b.inStockOffers.length > 0 ? 1 : 0) !== (a.inStockOffers.length > 0 ? 1 : 0)) {
      return (b.inStockOffers.length > 0 ? 1 : 0) - (a.inStockOffers.length > 0 ? 1 : 0);
    }
    return a.product.nameEn.localeCompare(b.product.nameEn);
  });
}

/**
 * Combines originally added cart items and newly selected unavailable/missing items into one
 * unified required basket without losing any quantities.
 */
export function mergeRequiredBasketItems(
  cartItems: CartItem[],
  missingItems: CartItem[]
): RequiredBasketItem[] {
  const byId = new Map<string, RequiredBasketItem>();
  for (const item of cartItems) {
    if (item.quantity <= 0) continue;
    byId.set(item.productId, {
      productId: item.productId,
      quantity: item.quantity,
      source: 'cart',
    });
  }
  for (const item of missingItems) {
    if (item.quantity <= 0) continue;
    const prev = byId.get(item.productId);
    if (prev) {
      byId.set(item.productId, {
        productId: item.productId,
        quantity: Math.max(prev.quantity, item.quantity),
        source: 'both',
      });
    } else {
      byId.set(item.productId, {
        productId: item.productId,
        quantity: item.quantity,
        source: 'missing',
      });
    }
  }
  return Array.from(byId.values());
}

/**
 * Evaluates ALL registered KiranaSetu shops against the unified required basket using live
 * shop-specific inventory and prices.
 * Prioritizes:
 * 1. Complete OPEN shops (100% items + quantities available) sorted by nearest distance then lowest basket total
 * 2. Complete CLOSED shops (for transparency, never selectable for instant checkout)
 * 3. Closest OPEN shops with highest availability (so customer can modify basket — NEVER splits orders)
 */
export function evaluateSingleShopFulfilment(params: {
  requiredItems: RequiredBasketItem[];
  stores: StoreInfo[];
  allShopsInventory: Partial<Record<StoreId, ShopInventoryMap>>;
  shopOwnerships: Partial<Record<StoreId, ShopOwnershipDoc>>;
  storeDistances: Record<StoreId, number>;
  globalProductMap: Record<string, GlobalCatalogProduct>;
  liveNow?: Date;
}): SmartBasketMatchSummary {
  const {
    requiredItems,
    stores,
    allShopsInventory,
    shopOwnerships,
    storeDistances,
    globalProductMap,
    liveNow = new Date(),
  } = params;

  if (requiredItems.length === 0) {
    return {
      evaluations: [],
      completeOpenShops: [],
      bestCompleteOpenShop: null,
      partialOpenShops: [],
    };
  }

  const evaluations: ShopFulfilmentEvaluation[] = stores.map((store) => {
    const invMap = allShopsInventory[store.id] ?? {};
    const catalog = buildShopCatalog(store.id, invMap);
    const catalogById: Record<string, Product> = {};
    for (const p of catalog) {
      catalogById[p.id] = p;
    }

    const liveStatus = evaluateLiveShopStatus(
      store,
      shopOwnerships[store.id],
      liveNow
    );
    const distanceKm = storeDistances[store.id] ?? 0;

    let matchedCount = 0;
    let totalBasketPrice = 0;
    const itemBreakdown: ShopItemFulfilmentDetail[] = [];

    for (const req of requiredItems) {
      const shopProd = catalogById[req.productId] ?? null;
      const fallbackProd = globalProductMap[req.productId]?.product ?? null;
      const inv = invMap[req.productId];
      const unitConfig = shopProd
        ? resolveUnitConfig(shopProd, inv)
        : (globalProductMap[req.productId]?.unitConfig ?? null);
      const validPrice = shopProd ? hasValidProductPrice(shopProd) : false;
      const availableQty = shopProd
        ? resolveStockBaseQty(shopProd, store.id, inv)
        : 0;

      if (shopProd && validPrice && unitConfig && availableQty >= req.quantity) {
        const lineTotal = computeLinePrice(
          req.quantity,
          shopProd.price,
          unitConfig
        );
        matchedCount += 1;
        totalBasketPrice += lineTotal;
        itemBreakdown.push({
          productId: req.productId,
          product: shopProd,
          requiredQty: req.quantity,
          availableQty,
          unitPrice: shopProd.price,
          lineTotal,
          unitConfig,
          status: 'sufficient',
          source: req.source,
        });
      } else if (shopProd && validPrice && unitConfig && availableQty > 0) {
        const partialLineTotal = computeLinePrice(
          req.quantity,
          shopProd.price,
          unitConfig
        );
        itemBreakdown.push({
          productId: req.productId,
          product: shopProd,
          requiredQty: req.quantity,
          availableQty,
          unitPrice: shopProd.price,
          lineTotal: partialLineTotal,
          unitConfig,
          status: 'insufficient',
          source: req.source,
        });
      } else {
        itemBreakdown.push({
          productId: req.productId,
          product: shopProd ?? fallbackProd,
          requiredQty: req.quantity,
          availableQty: 0,
          unitPrice: 0,
          lineTotal: 0,
          unitConfig,
          status: 'out-of-stock',
          source: req.source,
        });
      }
    }

    const canFulfilAll = matchedCount === requiredItems.length;
    const missingOrShortItems = itemBreakdown.filter(
      (i) => i.status !== 'sufficient'
    );

    return {
      store,
      isOpen: liveStatus.isOpen,
      statusReasonEn: liveStatus.formattedHoursEn,
      statusReasonKn: liveStatus.formattedHoursKn,
      distanceKm,
      matchedCount,
      totalRequiredCount: requiredItems.length,
      canFulfilAll,
      totalBasketPrice: Math.round(totalBasketPrice * 100) / 100,
      itemBreakdown,
      missingOrShortItems,
    };
  });

  evaluations.sort((a, b) => {
    // 1. Complete OPEN shops always first
    const aCompleteOpen = a.canFulfilAll && a.isOpen ? 1 : 0;
    const bCompleteOpen = b.canFulfilAll && b.isOpen ? 1 : 0;
    if (aCompleteOpen !== bCompleteOpen) return bCompleteOpen - aCompleteOpen;

    // 2. Among complete OPEN shops: nearest distance first, then lowest total basket price
    if (aCompleteOpen === 1 && bCompleteOpen === 1) {
      if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
      return a.totalBasketPrice - b.totalBasketPrice;
    }

    // 3. Complete CLOSED shops next (for visibility)
    if (a.canFulfilAll !== b.canFulfilAll) {
      return a.canFulfilAll ? -1 : 1;
    }

    // 4. Open partial shops before closed partial shops
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;

    // 5. Highest availability count, then nearest distance
    if (a.matchedCount !== b.matchedCount) return b.matchedCount - a.matchedCount;
    return a.distanceKm - b.distanceKm;
  });

  const completeOpenShops = evaluations.filter(
    (e) => e.canFulfilAll && e.isOpen
  );
  const partialOpenShops = evaluations.filter(
    (e) => !e.canFulfilAll && e.isOpen && e.matchedCount > 0
  );

  return {
    evaluations,
    completeOpenShops,
    bestCompleteOpenShop: completeOpenShops[0] ?? null,
    partialOpenShops,
  };
}
