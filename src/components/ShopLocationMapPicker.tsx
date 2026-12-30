import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertCircle,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShoppingBag,
  Star,
  Store,
  X,
} from 'lucide-react';
import { Language } from '../types';
import {
  detectCurrentGpsPosition,
  formatStructuredAddress,
  PlaceSearchCandidate,
  reverseGeocodeNominatim,
  searchNominatimPlaces,
} from '../services/locationService';
import {
  fetchGooglePlaceAutocomplete,
  fetchGooglePlaceDetailsFromSuggestion,
  fetchGoogleShopDetailsByPlaceId,
  GoogleAutocompleteItem,
  GoogleShopPlaceDetails,
  matchesRegisteredKiranaSetuShop,
  PhysicalKiranaPlace,
  searchGooglePlacesText,
  searchNearbyPhysicalKiranaStores,
} from '../services/googlePlacesService';
import { RegisteredShopPin } from '../services/kiranaDb';

const GOOGLE_MAPS_API_KEY = (
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? ''
).trim();
const GOOGLE_MAPS_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

export interface SelectedShopLocation {
  lat: number;
  lng: number;
  placeId?: string;
  selectedPlaceName?: string;
  formattedAddress: string;
  area: string;
  city: string;
  houseNumber?: string;
  streetName?: string;
  landmark?: string;
  pincode?: string;
  confirmed?: boolean;
}

interface ShopLocationMapPickerProps {
  lang: Language;
  value: SelectedShopLocation;
  onChange: (next: SelectedShopLocation) => void;
  insideApiProvider?: boolean;
  mode?: 'shop' | 'customer';
  existingShops?: RegisteredShopPin[];
  autoDetectOnMount?: boolean;
  onSelectGoogleShopDetails?: (details: GoogleShopPlaceDetails) => void;
  onClearGoogleShopDetails?: () => void;
}

interface CameraSyncProps {
  lat: number;
  lng: number;
  recenterTrigger: number;
  onPlacesLibReady: (lib: google.maps.PlacesLibrary | null) => void;
  onMapReady: (map: google.maps.Map | null) => void;
}

const GooglePickerHelper: React.FC<CameraSyncProps> = ({
  lat,
  lng,
  recenterTrigger,
  onPlacesLibReady,
  onMapReady,
}) => {
  const map = useMap();
  const placesLib = useMapsLibrary('places');

  useEffect(() => {
    onPlacesLibReady(placesLib);
  }, [placesLib, onPlacesLibReady]);

  useEffect(() => {
    onMapReady(map);
  }, [map, onMapReady]);

  useEffect(() => {
    if (!map || recenterTrigger === 0) return;
    map.panTo({ lat, lng });
    const currentZoom = map.getZoom();
    if (typeof currentZoom === 'number' && currentZoom < 16) {
      map.setZoom(16);
    }
  }, [map, lat, lng, recenterTrigger]);

  return null;
};

interface LeafletFallbackPickerProps {
  lat: number;
  lng: number;
  recenterTrigger: number;
  onPickCoords: (lat: number, lng: number) => void;
  existingShops?: RegisteredShopPin[];
  mode: 'shop' | 'customer';
}

const LeafletFallbackPicker: React.FC<LeafletFallbackPickerProps> = ({
  lat,
  lng,
  recenterTrigger,
  onPickCoords,
  existingShops = [],
  mode,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const existingLayerRef = useRef<L.LayerGroup | null>(null);
  const onPickRef = useRef(onPickCoords);
  onPickRef.current = onPickCoords;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [lat, lng],
      zoom: 15,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const existingLayer = L.layerGroup().addTo(map);
    existingLayerRef.current = existingLayer;

    const pinIcon = L.divIcon({
      className: 'kiranasetu-shop-pin',
      html: `<div style="width:30px;height:30px;border-radius:9999px;background:#236B48;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(0,0,0,0.32);display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;font-weight:700;">${mode === 'customer' ? '●' : '★'}</div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });

    const marker = L.marker([lat, lng], {
      icon: pinIcon,
      draggable: true,
      zIndexOffset: 500,
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      onPickRef.current(
        Number(pos.lat.toFixed(6)),
        Number(pos.lng.toFixed(6))
      );
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const nextLat = Number(e.latlng.lat.toFixed(6));
      const nextLng = Number(e.latlng.lng.toFixed(6));
      marker.setLatLng([nextLat, nextLng]);
      onPickRef.current(nextLat, nextLng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      existingLayerRef.current = null;
    };
  }, [mode]);

  useEffect(() => {
    const layer = existingLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const shop of existingShops) {
      const shopIcon = L.divIcon({
        className: 'kiranasetu-existing-shop-pin',
        html: `<div style="width:22px;height:22px;border-radius:8px;background:#375CA8;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;">S</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const m = L.marker([shop.lat, shop.lng], { icon: shopIcon });
      const popupEl = document.createElement('div');
      popupEl.style.fontSize = '11px';
      const titleEl = document.createElement('strong');
      titleEl.textContent = shop.nameEn;
      const areaEl = document.createElement('div');
      areaEl.textContent = shop.areaEn || 'Registered KiranaSetu Shop';
      popupEl.appendChild(titleEl);
      popupEl.appendChild(areaEl);
      m.bindPopup(popupEl);
      m.addTo(layer);
    }
  }, [existingShops]);

  useEffect(() => {
    if (markerRef.current) {
      markerRef.current.setLatLng([lat, lng]);
    }
    if (mapRef.current && recenterTrigger > 0) {
      mapRef.current.setView([lat, lng], Math.max(mapRef.current.getZoom(), 16));
    }
  }, [lat, lng, recenterTrigger]);

  return <div ref={containerRef} className="h-full w-full" />;
};

const ShopLocationMapPickerInner: React.FC<
  ShopLocationMapPickerProps & { useGoogleMap: boolean }
> = ({
  lang,
  value,
  onChange,
  useGoogleMap,
  mode = 'shop',
  existingShops = [],
  autoDetectOnMount = false,
  onSelectGoogleShopDetails,
  onClearGoogleShopDetails,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<PlaceSearchCandidate[]>([]);
  const [autocompleteItems, setAutocompleteItems] = useState<
    GoogleAutocompleteItem[]
  >([]);
  const [autocompleteLoading, setAutocompleteLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [detectingGps, setDetectingGps] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [recenterTrigger, setRecenterTrigger] = useState(0);
  const [placesLib, setPlacesLib] = useState<google.maps.PlacesLibrary | null>(
    null
  );
  const [activeExistingShop, setActiveExistingShop] =
    useState<RegisteredShopPin | null>(null);
  const [nearbyPhysicalStores, setNearbyPhysicalStores] = useState<
    PhysicalKiranaPlace[]
  >([]);
  const [activePhysicalStore, setActivePhysicalStore] =
    useState<PhysicalKiranaPlace | null>(null);
  const [fetchingStoreDetailsId, setFetchingStoreDetailsId] = useState<
    string | null
  >(null);
  const [loadingNearbyStores, setLoadingNearbyStores] = useState(false);
  const [nearbyStoresError, setNearbyStoresError] = useState<string | null>(
    null
  );
  const [scanTarget, setScanTarget] = useState<{
    lat: number;
    lng: number;
    radiusMeters: number;
    nonce: number;
  } | null>(null);

  const mapInstanceRef = useRef<google.maps.Map | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const sessionTokenRef =
    useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastAutoKeyRef = useRef<string | null>(null);
  const lastNearbyScanKeyRef = useRef<string | null>(null);
  const autoDetectedOnceRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSelectShopDetailsRef = useRef(onSelectGoogleShopDetails);
  onSelectShopDetailsRef.current = onSelectGoogleShopDetails;
  const onClearShopDetailsRef = useRef(onClearGoogleShopDetails);
  onClearShopDetailsRef.current = onClearGoogleShopDetails;

  const handleMapReady = useCallback((m: google.maps.Map | null) => {
    mapInstanceRef.current = m;
  }, []);

  useEffect(() => {
    return () => {
      geocodeAbortRef.current?.abort();
      searchAbortRef.current?.abort();
    };
  }, []);

  const reverseLookupAndEmit = useCallback(
    async (
      lat: number,
      lng: number,
      explicitPlaceId?: string,
      markConfirmed = true
    ) => {
      geocodeAbortRef.current?.abort();
      const controller = new AbortController();
      geocodeAbortRef.current = controller;
      setGeocoding(true);
      try {
        const res = await reverseGeocodeNominatim(lat, lng, controller.signal);
        if (controller.signal.aborted) return;
        const area =
          res.fields.area ||
          res.fields.streetName ||
          valueRef.current.area ||
          'Shivamogga';
        const city = res.fields.city || valueRef.current.city || 'Shivamogga';
        const formattedAddress =
          formatStructuredAddress(res.fields) ||
          res.displayName ||
          valueRef.current.formattedAddress;
        onChangeRef.current({
          lat,
          lng,
          placeId: explicitPlaceId,
          formattedAddress: formattedAddress.slice(0, 220),
          area: area.slice(0, 80),
          city: city.slice(0, 80),
          houseNumber: res.fields.houseNumber || valueRef.current.houseNumber,
          streetName: res.fields.streetName || valueRef.current.streetName,
          landmark: res.fields.landmark || valueRef.current.landmark,
          pincode: res.fields.pincode || valueRef.current.pincode,
          confirmed: markConfirmed,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        onChangeRef.current({
          ...valueRef.current,
          lat,
          lng,
          placeId: explicitPlaceId,
          confirmed: markConfirmed,
        });
      } finally {
        if (geocodeAbortRef.current === controller) {
          setGeocoding(false);
        }
      }
    },
    []
  );

  // Automatic one-shot geolocation detection on mount when requested
  useEffect(() => {
    if (!autoDetectOnMount || autoDetectedOnceRef.current) return;
    autoDetectedOnceRef.current = true;
    let cancelled = false;

    const runAutoDetect = async () => {
      setDetectingGps(true);
      const result = await detectCurrentGpsPosition(lang);
      if (cancelled) return;
      setDetectingGps(false);
      if (!result.ok) {
        setGpsNotice(
          lang === 'kn'
            ? 'GPS ಅನುಮತಿ ದೊರೆಯಲಿಲ್ಲ — ನಕ್ಷೆಯಲ್ಲಿ ಕ್ಲಿಕ್ ಮಾಡಿ ಅಥವಾ ವಿಳಾಸವನ್ನು ಹುಡುಕಿ ಕೈಯಾರೆ ಆಯ್ಕೆಮಾಡಿ.'
            : 'Location permission was not granted — search an address below or click/drag the map pin manually.'
        );
        return;
      }
      setGpsNotice(null);
      const { lat, lng } = result.location;
      onChangeRef.current({
        ...valueRef.current,
        lat,
        lng,
        placeId: undefined,
        confirmed: true,
      });
      setRecenterTrigger((n) => n + 1);
      void reverseLookupAndEmit(lat, lng, undefined, true);
    };

    void runAutoDetect();
    return () => {
      cancelled = true;
    };
  }, [autoDetectOnMount, lang, reverseLookupAndEmit]);

  // Debounced Places API (New) Autocomplete suggestions with session token
  const trimmedSearch = searchQuery.trim();
  const biasLatKey = value.lat.toFixed(2);
  const biasLngKey = value.lng.toFixed(2);

  useEffect(() => {
    if (!placesLib || trimmedSearch.length < 2) {
      setAutocompleteItems([]);
      setAutocompleteLoading(false);
      if (trimmedSearch.length === 0) {
        lastAutoKeyRef.current = null;
      }
      return;
    }

    const reqKey = `${trimmedSearch}::${biasLatKey},${biasLngKey}`;
    if (lastAutoKeyRef.current === reqKey) return;

    let cancelled = false;
    let completed = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      lastAutoKeyRef.current = reqKey;

      const { AutocompleteSessionToken } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      setAutocompleteLoading(true);
      fetchGooglePlaceAutocomplete(
        placesLib,
        trimmedSearch,
        sessionTokenRef.current,
        { lat: Number(biasLatKey), lng: Number(biasLngKey) }
      )
        .then((items) => {
          if (cancelled) return;
          completed = true;
          setAutocompleteItems(items);
          setAutocompleteLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          // Latch lastAutoKeyRef on error — do not auto-retry
          completed = true;
          setAutocompleteItems([]);
          setAutocompleteLoading(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (!completed && lastAutoKeyRef.current === reqKey) {
        lastAutoKeyRef.current = null;
      }
    };
  }, [placesLib, trimmedSearch, biasLatKey, biasLngKey]);

  // Discover ALL nearby physical kirana / grocery stores via Google Maps Places API (New) Nearby Search
  // Strictly primitive dependencies + latched request key to prevent infinite loops or redundant quota usage
  const scanLat = scanTarget ? scanTarget.lat : value.lat;
  const scanLng = scanTarget ? scanTarget.lng : value.lng;
  const scanRadiusMeters = scanTarget ? scanTarget.radiusMeters : 3000;
  const scanNonce = scanTarget ? scanTarget.nonce : 0;
  const quantizedScanLat = (Math.round(scanLat * 300) / 300).toFixed(3);
  const quantizedScanLng = (Math.round(scanLng * 300) / 300).toFixed(3);
  const quantizedRadius = Math.round(scanRadiusMeters / 500) * 500;
  const nearbyScanKey = `${quantizedScanLat},${quantizedScanLng},${quantizedRadius},${scanNonce}`;

  useEffect(() => {
    if (mode !== 'shop' || !useGoogleMap || !placesLib) return;
    if (lastNearbyScanKeyRef.current === nearbyScanKey) return;

    let cancelled = false;
    setLoadingNearbyStores(true);
    setNearbyStoresError(null);

    searchNearbyPhysicalKiranaStores({
      placesLib,
      lat: Number(quantizedScanLat),
      lng: Number(quantizedScanLng),
      radiusMeters: quantizedRadius,
      forceRefresh: scanNonce > 0,
    })
      .then((stores) => {
        if (cancelled) return;
        lastNearbyScanKeyRef.current = nearbyScanKey;
        setNearbyPhysicalStores(stores);
        setLoadingNearbyStores(false);
      })
      .catch(() => {
        if (cancelled) return;
        // Latch key on failure — never auto-retry inside useEffect
        lastNearbyScanKeyRef.current = nearbyScanKey;
        setNearbyStoresError(
          lang === 'kn'
            ? 'ಹತ್ತಿರದ ಭೌತಿಕ ಕಿರಾಣಿ ಅಂಗಡಿಗಳನ್ನು ಲೋಡ್ ಮಾಡಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ನಕ್ಷೆಯಲ್ಲಿ ಪಿನ್ ಇರಿಸಿ.'
            : 'Could not load nearby physical kirana stores right now. You can retry or place your pin directly.'
        );
        setLoadingNearbyStores(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    mode,
    useGoogleMap,
    placesLib,
    nearbyScanKey,
    quantizedScanLat,
    quantizedScanLng,
    quantizedRadius,
    scanNonce,
    lang,
  ]);

  // Real-world Google Maps kirana stores that are NOT already represented by a KiranaSetu registered marker
  const unregisteredPhysicalStores = useMemo(() => {
    if (mode !== 'shop') return [];
    return nearbyPhysicalStores.filter(
      (place) => !matchesRegisteredKiranaSetuShop(place, existingShops)
    );
  }, [mode, nearbyPhysicalStores, existingShops]);

  const handleScanVisibleArea = useCallback(() => {
    const map = mapInstanceRef.current;
    let centerLat = valueRef.current.lat;
    let centerLng = valueRef.current.lng;
    let radiusMeters = 3000;

    if (map) {
      const center = map.getCenter();
      if (center) {
        centerLat = Number(center.lat().toFixed(6));
        centerLng = Number(center.lng().toFixed(6));
      }
      const bounds = map.getBounds();
      if (bounds) {
        const ne = bounds.getNorthEast();
        const sw = bounds.getSouthWest();
        const dLatKm = Math.abs(ne.lat() - sw.lat()) * 111;
        const dLngKm =
          Math.abs(ne.lng() - sw.lng()) *
          111 *
          Math.cos((centerLat * Math.PI) / 180);
        const halfDiagMeters = Math.round(
          (Math.sqrt(dLatKm * dLatKm + dLngKm * dLngKm) / 2) * 1000
        );
        if (Number.isFinite(halfDiagMeters) && halfDiagMeters > 0) {
          radiusMeters = Math.max(1000, Math.min(8000, halfDiagMeters));
        }
      }
    }

    setScanTarget((prev) => ({
      lat: centerLat,
      lng: centerLng,
      radiusMeters,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);

  const handleSelectPhysicalStoreAsPin = useCallback(
    async (store: PhysicalKiranaPlace) => {
      setActiveExistingShop(null);
      setGpsNotice(null);
      setSearchError(null);

      let fetchedDetails: GoogleShopPlaceDetails | null = null;
      if (placesLib) {
        setFetchingStoreDetailsId(store.id);
        try {
          fetchedDetails = await fetchGoogleShopDetailsByPlaceId(
            placesLib,
            store.id
          );
        } catch {
          fetchedDetails = null;
        } finally {
          setFetchingStoreDetailsId(null);
        }
      }

      setActivePhysicalStore(null);

      if (fetchedDetails) {
        onChangeRef.current({
          lat: fetchedDetails.lat,
          lng: fetchedDetails.lng,
          placeId: fetchedDetails.placeId,
          selectedPlaceName: fetchedDetails.name || store.name,
          formattedAddress: (
            fetchedDetails.formattedAddress ||
            store.formattedAddress ||
            valueRef.current.formattedAddress
          ).slice(0, 220),
          area: (
            fetchedDetails.area ||
            valueRef.current.area ||
            'Shivamogga'
          ).slice(0, 80),
          city: (
            fetchedDetails.city ||
            valueRef.current.city ||
            'Shivamogga'
          ).slice(0, 80),
          houseNumber: fetchedDetails.fields.houseNumber,
          streetName: fetchedDetails.fields.streetName,
          landmark: fetchedDetails.fields.landmark,
          pincode: fetchedDetails.pincode || undefined,
          confirmed: true,
        });
        setRecenterTrigger((n) => n + 1);
        onSelectShopDetailsRef.current?.(fetchedDetails);
        return;
      }

      // Fallback using the real Nearby Search data if fetchFields was unavailable
      const addressParts = (store.formattedAddress ?? '')
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const inferredArea =
        addressParts.length >= 2
          ? addressParts[addressParts.length - 3] ||
            addressParts[0] ||
            valueRef.current.area ||
            'Shivamogga'
          : valueRef.current.area || 'Shivamogga';

      const fallbackDetails: GoogleShopPlaceDetails = {
        placeId: store.id,
        name: store.name,
        formattedAddress: store.formattedAddress || '',
        area: inferredArea,
        city: valueRef.current.city || 'Shivamogga',
        pincode: '',
        phone: null,
        lat: store.lat,
        lng: store.lng,
        categoryLabel: store.categoryLabel,
        openingTime: null,
        closingTime: null,
        googleMapsURI: store.googleMapsURI,
        fields: {
          houseNumber: '',
          streetName: '',
          area: inferredArea,
          landmark: store.name,
          city: valueRef.current.city || 'Shivamogga',
          pincode: '',
        },
      };

      onChangeRef.current({
        ...valueRef.current,
        lat: store.lat,
        lng: store.lng,
        placeId: store.id,
        selectedPlaceName: store.name,
        formattedAddress: (
          store.formattedAddress ||
          valueRef.current.formattedAddress
        ).slice(0, 220),
        area: inferredArea.slice(0, 80),
        confirmed: true,
      });
      setRecenterTrigger((n) => n + 1);
      onSelectShopDetailsRef.current?.(fallbackDetails);
      if (!store.formattedAddress) {
        void reverseLookupAndEmit(store.lat, store.lng, store.id, true);
      }
    },
    [placesLib, reverseLookupAndEmit]
  );

  const handlePinPick = useCallback(
    (lat: number, lng: number) => {
      setGpsNotice(null);
      setActiveExistingShop(null);
      setActivePhysicalStore(null);
      onClearShopDetailsRef.current?.();
      onChangeRef.current({
        ...valueRef.current,
        lat,
        lng,
        placeId: undefined,
        selectedPlaceName: undefined,
        confirmed: true,
      });
      void reverseLookupAndEmit(lat, lng, undefined, true);
    },
    [reverseLookupAndEmit]
  );

  const handleDetectGps = async () => {
    setDetectingGps(true);
    setGpsNotice(null);
    const result = await detectCurrentGpsPosition(lang);
    setDetectingGps(false);
    if (!result.ok) {
      setGpsNotice(result.message);
      return;
    }
    onClearShopDetailsRef.current?.();
    const { lat, lng } = result.location;
    onChangeRef.current({
      ...valueRef.current,
      lat,
      lng,
      placeId: undefined,
      selectedPlaceName: undefined,
      confirmed: true,
    });
    setRecenterTrigger((n) => n + 1);
    void reverseLookupAndEmit(lat, lng, undefined, true);
  };

  const applyCandidate = (cand: PlaceSearchCandidate) => {
    setCandidates([]);
    setAutocompleteItems([]);
    setSearchError(null);
    setGpsNotice(null);
    setSearchQuery(cand.shortTitle);
    const area =
      cand.fields.area ||
      cand.shortTitle ||
      cand.fields.streetName ||
      'Shivamogga';
    const city = cand.fields.city || 'Shivamogga';
    const formattedAddress =
      formatStructuredAddress(cand.fields) || cand.displayName;
    onChangeRef.current({
      lat: cand.lat,
      lng: cand.lng,
      placeId: cand.placeId,
      formattedAddress: formattedAddress.slice(0, 220),
      area: area.slice(0, 80),
      city: city.slice(0, 80),
      houseNumber: cand.fields.houseNumber,
      streetName: cand.fields.streetName,
      landmark: cand.fields.landmark,
      pincode: cand.fields.pincode,
      confirmed: true,
    });
    setRecenterTrigger((n) => n + 1);
  };

  const handleChooseAutocomplete = async (item: GoogleAutocompleteItem) => {
    setSearching(true);
    setSearchError(null);
    try {
      const details = await fetchGooglePlaceDetailsFromSuggestion(
        item.suggestion,
        mode === 'shop'
      );
      // Session token is consumed by fetchFields — reset for next search
      sessionTokenRef.current = null;
      lastAutoKeyRef.current = null;
      if (details) {
        applyCandidate(details);
        if (mode === 'shop' && details.shopDetails) {
          onSelectShopDetailsRef.current?.(details.shopDetails);
        }
      } else {
        setSearchError(
          'Could not resolve coordinates for that place. Click or drag the pin on the map.'
        );
      }
    } catch {
      sessionTokenRef.current = null;
      setSearchError(
        'Could not fetch place details right now. Click or drag the pin on the map.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchError(
        lang === 'kn'
          ? 'ಹುಡುಕಲು ಕನಿಷ್ಠ 2 ಅಕ್ಷರಗಳನ್ನು ನಮೂದಿಸಿ.'
          : 'Enter at least 2 characters to search a location.'
      );
      return;
    }
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearching(true);
    setSearchError(null);
    setAutocompleteItems([]);
    try {
      let results: PlaceSearchCandidate[] = [];
      if (placesLib) {
        try {
          results = await searchGooglePlacesText(placesLib, q, {
            lat: value.lat,
            lng: value.lng,
          });
        } catch {
          results = await searchNominatimPlaces(q, controller.signal);
        }
      } else {
        results = await searchNominatimPlaces(q, controller.signal);
      }
      if (controller.signal.aborted) return;
      setCandidates(results);
      if (results.length === 0) {
        setSearchError(
          lang === 'kn'
            ? `"${q}" ಗೆ ಸ್ಥಳ ಕಂಡುಬಂದಿಲ್ಲ. ನಕ್ಷೆಯಲ್ಲಿ ಪಿನ್ ಕ್ಲಿಕ್ ಮಾಡಿ.`
            : `No places matched "${q}". Click or drag the pin directly on the map.`
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setSearchError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not search places right now. Click directly on the map to place your pin.'
      );
    } finally {
      if (searchAbortRef.current === controller) {
        setSearching(false);
      }
    }
  };

  const isCustomerMode = mode === 'customer';

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#DCE6DF] bg-[#F8FBF9] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E5C3E]">
          <MapPin className="h-3.5 w-3.5 text-[#236B48]" />
          {isCustomerMode
            ? lang === 'kn'
              ? 'ಗೂಗಲ್ ನಕ್ಷೆಯಲ್ಲಿ ನಿಮ್ಮ ವಿತರಣಾ ಸ್ಥಳವನ್ನು ಪಿನ್ ಮಾಡಿ *'
              : 'Pin Your Exact Delivery Location on Google Maps *'
            : lang === 'kn'
              ? 'ನಕ್ಷೆಯಲ್ಲಿ ನಿಮ್ಮ ಹೊಸ ಅಂಗಡಿಯ ನಿಖರ ಸ್ಥಳ ಆಯ್ಕೆಮಾಡಿ *'
              : 'Pin Your Exact New Shop Location on Google Maps *'}
        </span>

        <button
          type="button"
          onClick={() => void handleDetectGps()}
          disabled={detectingGps}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5DEC9] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#236B48] hover:bg-[#EAF5EE] disabled:opacity-60 cursor-pointer"
        >
          {detectingGps ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Crosshair className="h-3 w-3" />
          )}
          <span>
            {detectingGps
              ? lang === 'kn'
                ? 'ಸ್ಥಳ ಪಡೆಯಲಾಗುತ್ತಿದೆ...'
                : 'Detecting GPS...'
              : lang === 'kn'
                ? 'GPS ಸ್ಥಳ ಗುರುತಿಸಿ'
                : 'Detect My Location'}
          </span>
        </button>
      </div>

      {/* Place Autocomplete + Search Input */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7A7E77]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchError(null);
            setCandidates([]);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleSearch();
            }
          }}
          placeholder={
            isCustomerMode
              ? lang === 'kn'
                ? 'ನಿಮ್ಮ ರಸ್ತೆ, ಬಡಾವಣೆ ಅಥವಾ ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್ ಹುಡುಕಿ...'
                : 'Search your street, apartment, area, or landmark (Google Maps Autocomplete)...'
              : lang === 'kn'
                ? 'ಅಂಗಡಿ ಹೆಸರು ಅಥವಾ ಪ್ರದೇಶ ಹುಡುಕಿ (ಉದಾ: Gandhi Bazaar, Shivamogga)'
                : 'Search shop street, landmark, or area (Google Maps Autocomplete)...'
          }
          className="w-full rounded-xl border border-[#DCE6DF] bg-white py-2 pl-9 pr-20 text-xs text-[#1F241F] placeholder:text-[#989C94] focus:border-[#236B48] focus:outline-none"
        />
        {searchQuery && !searching && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setCandidates([]);
              setAutocompleteItems([]);
              setSearchError(null);
            }}
            aria-label="Clear search"
            className="absolute right-[66px] top-1/2 -translate-y-1/2 rounded p-1 text-[#7A7E77] hover:text-[#1F241F] cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={() => void handleSearch()}
          disabled={searching}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg bg-[#236B48] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1B5539] disabled:opacity-50 cursor-pointer"
        >
          {searching || autocompleteLoading ? '...' : lang === 'kn' ? 'ಹುಡುಕಿ' : 'Find'}
        </button>
      </div>

      {/* Live Google Places (New) Autocomplete Dropdown */}
      {autocompleteItems.length > 0 && candidates.length === 0 && (
        <ul className="max-h-44 divide-y divide-[#F0EBE1] overflow-y-auto rounded-xl border border-[#DCE6DF] bg-white shadow-sm soft-scroll">
          {autocompleteItems.map((item) => (
            <li key={item.placeId}>
              <button
                type="button"
                onClick={() => void handleChooseAutocomplete(item)}
                className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs hover:bg-[#F4FAF6] cursor-pointer"
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#236B48]" />
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[#1F241F]">
                    {item.mainText}
                  </p>
                  {item.secondaryText && (
                    <p className="truncate text-[11px] text-[#666B64]">
                      {item.secondaryText}
                    </p>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Explicit Text Search Results Dropdown */}
      {candidates.length > 0 && (
        <ul className="max-h-44 divide-y divide-[#F0EBE1] overflow-y-auto rounded-xl border border-[#DCE6DF] bg-white shadow-sm soft-scroll">
          {candidates.map((cand, idx) => (
            <li key={`${cand.lat}-${cand.lng}-${idx}`}>
              <button
                type="button"
                onClick={() => applyCandidate(cand)}
                className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs hover:bg-[#F4FAF6] cursor-pointer"
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#236B48]" />
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[#1F241F]">
                    {cand.shortTitle}
                  </p>
                  {cand.subtitle && (
                    <p className="truncate text-[11px] text-[#666B64]">
                      {cand.subtitle}
                    </p>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {(searchError || gpsNotice) && (
        <p className="flex items-start gap-1.5 rounded-xl border border-[#F3DFB4] bg-[#FEF9EE] px-2.5 py-2 text-[11px] text-[#8E5611]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{searchError || gpsNotice}</span>
        </p>
      )}

      {/* Interactive Map Canvas */}
      <div
        className={`relative w-full overflow-hidden rounded-xl border border-[#DCE6DF] bg-[#ECE7DC] ${
          isCustomerMode ? 'h-60' : 'h-72'
        }`}
      >
        {useGoogleMap ? (
          <GoogleMap
            mapId="DEMO_MAP_ID"
            internalUsageAttributionIds={GOOGLE_MAPS_ATTRIBUTION_IDS}
            defaultCenter={{ lat: value.lat, lng: value.lng }}
            defaultZoom={15}
            gestureHandling="greedy"
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            clickableIcons={false}
            className="h-full w-full"
            onClick={(e) => {
              const ll = e.detail.latLng;
              if (ll) {
                handlePinPick(
                  Number(ll.lat.toFixed(6)),
                  Number(ll.lng.toFixed(6))
                );
              }
            }}
          >
            <GooglePickerHelper
              lat={value.lat}
              lng={value.lng}
              recenterTrigger={recenterTrigger}
              onPlacesLibReady={setPlacesLib}
              onMapReady={handleMapReady}
            />

            {/* Nearby Physical Kirana Stores from Google Maps Places API (Distinct Warm Amber Markers) */}
            {!isCustomerMode &&
              unregisteredPhysicalStores.map((place) => (
                <AdvancedMarker
                  key={place.id}
                  position={{ lat: place.lat, lng: place.lng }}
                  zIndex={15}
                  onClick={() => {
                    setActiveExistingShop(null);
                    setActivePhysicalStore(place);
                  }}
                >
                  <div
                    title={`${place.name} — ${place.categoryLabel} (Google Maps)`}
                    className="flex flex-col items-center select-none cursor-pointer group"
                  >
                    <div className="mb-0.5 max-w-[116px] truncate rounded-md border border-[#FDE68A] bg-[#92400E]/92 px-1.5 py-0.5 text-[9px] font-semibold text-white shadow-xs group-hover:bg-[#78350F]">
                      {place.name}
                    </div>
                    <div className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-[#D97706] text-white shadow-md group-hover:scale-105 transition-transform">
                      <ShoppingBag className="h-3 w-3" />
                    </div>
                  </div>
                </AdvancedMarker>
              ))}

            {/* Existing Already-Registered KiranaSetu Shops (Distinct Royal Blue Markers) */}
            {!isCustomerMode &&
              existingShops.map((shop) => (
                <AdvancedMarker
                  key={shop.shopId}
                  position={{ lat: shop.lat, lng: shop.lng }}
                  zIndex={25}
                  onClick={() => {
                    setActivePhysicalStore(null);
                    setActiveExistingShop(shop);
                  }}
                >
                  <div
                    title={`${shop.nameEn} (${shop.areaEn}) — Already Registered on KiranaSetu`}
                    className="flex flex-col items-center select-none cursor-pointer group"
                  >
                    <div className="mb-0.5 max-w-[122px] truncate rounded-md border border-white/80 bg-[#2C457A]/95 px-1.5 py-0.5 text-[9.5px] font-semibold text-white shadow-xs">
                      {shop.nameEn}
                    </div>
                    <div className="relative flex h-6.5 w-6.5 items-center justify-center rounded-lg border-2 border-white bg-[#2E56A6] text-white shadow-md group-hover:scale-105 transition-transform">
                      <Store className="h-3.5 w-3.5" />
                      <span
                        className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-white bg-[#22C55E]"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </AdvancedMarker>
              ))}

            {/* InfoWindow for Nearby Physical Kirana Store (Google Maps) */}
            {!isCustomerMode && activePhysicalStore && (
              <InfoWindow
                position={{
                  lat: activePhysicalStore.lat,
                  lng: activePhysicalStore.lng,
                }}
                onCloseClick={() => setActivePhysicalStore(null)}
              >
                <div className="max-w-[235px] space-y-1.5 p-0.5 text-xs text-[#1F241F]">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold leading-snug text-[#1F241F]">
                      {activePhysicalStore.name}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                    <ShoppingBag className="h-2.5 w-2.5" />
                    {activePhysicalStore.categoryLabel} ·{' '}
                    {lang === 'kn' ? 'ಭೌತಿಕ ಅಂಗಡಿ' : 'Not on KiranaSetu yet'}
                  </span>
                  {activePhysicalStore.formattedAddress && (
                    <p className="text-[11px] leading-snug text-[#535852]">
                      {activePhysicalStore.formattedAddress}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-[#666B64]">
                    {activePhysicalStore.rating !== null && (
                      <span className="inline-flex items-center gap-0.5 font-semibold text-[#B45309]">
                        <Star className="h-2.5 w-2.5 fill-[#D97706] text-[#D97706]" />
                        {activePhysicalStore.rating}
                        {activePhysicalStore.userRatingCount !== null
                          ? ` (${activePhysicalStore.userRatingCount})`
                          : ''}
                      </span>
                    )}
                    <span className="tabular-nums">
                      {activePhysicalStore.distanceKm < 1
                        ? `${Math.round(activePhysicalStore.distanceKm * 1000)} m`
                        : `${activePhysicalStore.distanceKm.toFixed(1)} km`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={fetchingStoreDetailsId === activePhysicalStore.id}
                      onClick={() =>
                        void handleSelectPhysicalStoreAsPin(activePhysicalStore)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#236B48] px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-[#1B5539] disabled:opacity-70 cursor-pointer"
                    >
                      {fetchingStoreDetailsId === activePhysicalStore.id && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      <span>
                        {fetchingStoreDetailsId === activePhysicalStore.id
                          ? lang === 'kn'
                            ? 'ವಿವರ ಪಡೆಯಲಾಗುತ್ತಿದೆ...'
                            : 'Fetching Details...'
                          : lang === 'kn'
                            ? 'ಈ ಅಂಗಡಿ ಆಯ್ಕೆಮಾಡಿ ಮತ್ತು ವಿವರ ಪಡೆಯಿರಿ'
                            : 'Select Store & Fetch Details'}
                      </span>
                    </button>
                    {activePhysicalStore.googleMapsURI && (
                      <a
                        href={activePhysicalStore.googleMapsURI}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#2E56A6] hover:underline"
                      >
                        <span>Maps</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                  </div>
                </div>
              </InfoWindow>
            )}

            {/* InfoWindow for Already Registered KiranaSetu Shop */}
            {!isCustomerMode && activeExistingShop && (
              <InfoWindow
                position={{
                  lat: activeExistingShop.lat,
                  lng: activeExistingShop.lng,
                }}
                onCloseClick={() => setActiveExistingShop(null)}
              >
                <div className="max-w-[225px] space-y-1 p-0.5 text-xs text-[#1F241F]">
                  <p className="font-semibold leading-snug text-[#1F241F]">
                    {activeExistingShop.nameEn}
                  </p>
                  <p className="text-[11px] leading-snug text-[#535852]">
                    {activeExistingShop.addressEn || activeExistingShop.areaEn}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E8EFFB] px-2 py-0.5 text-[10px] font-bold text-[#2C457A]">
                      <Store className="h-2.5 w-2.5" />
                      {lang === 'kn'
                        ? 'ಕಿರಾಣಾಸೇತುದಲ್ಲಿ ನೋಂದಾಯಿಸಲಾಗಿದೆ'
                        : 'Registered on KiranaSetu'}
                    </span>
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        activeExistingShop.isOpenNow
                          ? 'bg-[#EAF5EE] text-[#236B48]'
                          : 'bg-[#FDF0EB] text-[#B84A27]'
                      }`}
                    >
                      {activeExistingShop.isOpenNow ? 'OPEN' : 'CLOSED'}
                    </span>
                  </div>
                </div>
              </InfoWindow>
            )}

            {/* Movable Primary Pin (New Shop Pin or Customer Delivery Pin) */}
            <AdvancedMarker
              position={{ lat: value.lat, lng: value.lng }}
              draggable
              zIndex={50}
              anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM}
              onDragEnd={(ev) => {
                const ll = ev.latLng;
                if (ll) {
                  const lat =
                    typeof ll.lat === 'function' ? ll.lat() : Number(ll.lat);
                  const lng =
                    typeof ll.lng === 'function' ? ll.lng() : Number(ll.lng);
                  if (Number.isFinite(lat) && Number.isFinite(lng)) {
                    handlePinPick(
                      Number(lat.toFixed(6)),
                      Number(lng.toFixed(6))
                    );
                  }
                }
              }}
            >
              <div className="flex flex-col items-center select-none">
                <div className="mb-1 rounded-full border border-white bg-[#236B48] px-2.5 py-0.5 text-[10px] font-bold text-white shadow-md whitespace-nowrap">
                  {isCustomerMode
                    ? lang === 'kn'
                      ? 'ನಿಮ್ಮ ವಿತರಣಾ ಪಿನ್ (ಎಳೆಯಿರಿ)'
                      : 'Your Delivery Pin (Drag / Click)'
                    : lang === 'kn'
                      ? 'ಹೊಸ ಅಂಗಡಿ ಪಿನ್ (ಎಳೆಯಿರಿ)'
                      : 'New Shop Pin (Drag / Click)'}
                </div>
                <div className="flex h-8 w-8 items-center justify-center rounded-full border-[3px] border-white bg-[#236B48] text-xs font-bold text-white shadow-lg ring-4 ring-[#236B48]/25">
                  {isCustomerMode ? '●' : '★'}
                </div>
              </div>
            </AdvancedMarker>
          </GoogleMap>
        ) : (
          <LeafletFallbackPicker
            lat={value.lat}
            lng={value.lng}
            recenterTrigger={recenterTrigger}
            onPickCoords={handlePinPick}
            existingShops={isCustomerMode ? [] : existingShops}
            mode={mode}
          />
        )}

        {/* Quick "Scan This Area" floating action in Shop Mode so owners can explore any neighborhood */}
        {!isCustomerMode && useGoogleMap && placesLib && (
          <button
            type="button"
            onClick={handleScanVisibleArea}
            disabled={loadingNearbyStores}
            className="absolute right-2.5 top-2.5 z-10 inline-flex items-center gap-1.5 rounded-xl border border-[#DCE6DF] bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-[#1F241F] shadow-sm backdrop-blur-xs hover:bg-[#F4FAF6] disabled:opacity-70 cursor-pointer"
          >
            {loadingNearbyStores ? (
              <Loader2 className="h-3 w-3 animate-spin text-[#D97706]" />
            ) : (
              <RefreshCw className="h-3 w-3 text-[#236B48]" />
            )}
            <span>
              {loadingNearbyStores
                ? lang === 'kn'
                  ? 'ಅಂಗಡಿಗಳನ್ನು ಹುಡುಕಲಾಗುತ್ತಿದೆ...'
                  : 'Scanning kirana stores...'
                : lang === 'kn'
                  ? 'ಈ ಪ್ರದೇಶದಲ್ಲಿ ಹುಡುಕಿ'
                  : 'Scan This Area'}
            </span>
          </button>
        )}
      </div>

      {/* Distinct 3-Marker Legend (Always shown in Shop Mode — shows New Shop Pin, Physical Kirana Stores, & Registered KiranaSetu Shops) */}
      {!isCustomerMode && (
        <div className="space-y-1.5 rounded-xl border border-[#E5ECE7] bg-white px-2.5 py-2 text-[11px] text-[#4E5650]">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#1F241F]">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#236B48] text-[9px] text-white">
                ★
              </span>
              {lang === 'kn' ? 'ನಿಮ್ಮ ಹೊಸ ಅಂಗಡಿ ಪಿನ್' : 'Your New Shop Pin'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#D97706] text-white">
                <ShoppingBag className="h-2.5 w-2.5" />
              </span>
              <span>
                {lang === 'kn'
                  ? `ಹತ್ತಿರದ ಭೌತಿಕ ಕಿರಾಣಿ ಅಂಗಡಿಗಳು (${unregisteredPhysicalStores.length})`
                  : `Nearby Physical Kirana Stores (${unregisteredPhysicalStores.length})`}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-[#2E56A6] text-white">
                <Store className="h-2.5 w-2.5" />
              </span>
              <span>
                {lang === 'kn'
                  ? `ಕಿರಾಣಾಸೇತು ನೋಂದಾಯಿತ (${existingShops.length})`
                  : `Registered on KiranaSetu (${existingShops.length})`}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#6B726C]">
            <span>
              {lang === 'kn'
                ? 'ಅಂಗಡಿ ಹೆಸರು ಮತ್ತು ವಿಳಾಸ ನೋಡಲು ಯಾವುದೇ ಮಾರ್ಕರ್ ಕ್ಲಿಕ್ ಮಾಡಿ. ಹಸಿರು ಪಿನ್ ಎಳೆದು ನಿಖರ ಸ್ಥಳ ಆಯ್ಕೆಮಾಡಿ.'
                : 'Tap any amber or blue marker to inspect store name & address, or drag the green pin to your exact storefront.'}
            </span>
            {nearbyStoresError && (
              <button
                type="button"
                onClick={handleScanVisibleArea}
                className="font-semibold text-[#B45309] underline hover:text-[#92400E] cursor-pointer"
              >
                {lang === 'kn' ? 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ' : 'Retry Nearby Search'}
              </button>
            )}
          </div>

          {nearbyStoresError && (
            <p className="flex items-start gap-1.5 rounded-lg border border-[#F3DFB4] bg-[#FEF9EE] px-2 py-1.5 text-[10.5px] text-[#8E5611]">
              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{nearbyStoresError}</span>
            </p>
          )}
        </div>
      )}

      {/* Live Coordinates Readout + Explicit Confirm Location Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#535852]">
        <span className="tabular-nums font-medium">
          Lat: <strong className="text-[#1F241F]">{value.lat.toFixed(6)}</strong>{' '}
          · Lng: <strong className="text-[#1F241F]">{value.lng.toFixed(6)}</strong>
        </span>

        <div className="flex items-center gap-2">
          {geocoding ? (
            <span className="inline-flex items-center gap-1 font-medium text-[#236B48]">
              <Loader2 className="h-3 w-3 animate-spin" />
              {lang === 'kn' ? 'ವಿಳಾಸ ಪಡೆಯಲಾಗುತ್ತಿದೆ...' : 'Fetching address...'}
            </span>
          ) : value.confirmed ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF5EE] px-2 py-0.5 text-[10.5px] font-semibold text-[#236B48]">
              <CheckCircle2 className="h-3 w-3" />
              {lang === 'kn' ? 'ಸ್ಥಳ ದೃಢೀಕರಿಸಲಾಗಿದೆ' : 'Pin Confirmed'}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                onChangeRef.current({ ...valueRef.current, confirmed: true });
                void reverseLookupAndEmit(
                  valueRef.current.lat,
                  valueRef.current.lng,
                  valueRef.current.placeId,
                  true
                );
              }}
              className="rounded-lg bg-[#236B48] px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-[#1B5539] cursor-pointer"
            >
              {lang === 'kn' ? 'ಈ ಸ್ಥಳ ದೃಢೀಕರಿಸಿ' : 'Confirm Pin Location'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const ShopLocationMapPicker: React.FC<ShopLocationMapPickerProps> = (
  props
) => {
  const [googleUnavailable, setGoogleUnavailable] = useState(
    !GOOGLE_MAPS_API_KEY
  );

  useEffect(() => {
    if (!GOOGLE_MAPS_API_KEY) {
      setGoogleUnavailable(true);
      return;
    }
    const w = window as unknown as { gm_authFailure?: () => void };
    const prevAuthFailure = w.gm_authFailure;
    w.gm_authFailure = () => {
      setGoogleUnavailable(true);
      prevAuthFailure?.();
    };
    const onQuota = () => setGoogleUnavailable(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => {
      w.gm_authFailure = prevAuthFailure;
      window.removeEventListener('gmp-quota-exceeded', onQuota);
    };
  }, []);

  if (googleUnavailable || !GOOGLE_MAPS_API_KEY) {
    return <ShopLocationMapPickerInner {...props} useGoogleMap={false} />;
  }

  if (props.insideApiProvider) {
    return <ShopLocationMapPickerInner {...props} useGoogleMap />;
  }

  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      region="IN"
      language={props.lang === 'kn' ? 'kn' : 'en'}
      onError={() => setGoogleUnavailable(true)}
    >
      <ShopLocationMapPickerInner {...props} useGoogleMap />
    </APIProvider>
  );
};
