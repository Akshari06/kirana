import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FileText,
  Loader2,
  Mic,
  MicOff,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Product, StockMatrix } from '../data/products';
import { ProductImage } from './ProductImage';
import { STORES, StoreId, StoreInfo } from '../data/stores';
import {
  buildReviewedItemsFromLines,
  ChithaInputEntry,
  evaluateReviewedItems,
  matchSingleQueryToProduct,
  parseLineQuantity,
  ReviewedListItem,
  SAMPLE_CHITHAS,
  splitSpokenOrTypedList,
  StockQtyResolver,
  UnitConfigResolver,
} from '../utils/chithaMatcher';
import { preprocessImageForOcr } from '../utils/imagePreprocess';
import {
  computeLinePrice,
  formatBaseQty,
  formatPricePerUnit,
  parseRequestedQuantityToBaseQty,
} from '../utils/unitMath';
import { useVoiceRecognition } from '../hooks/useVoiceRecognition';
import { Language, ShopOwnershipDoc, SpeechLang } from '../types';
import { evaluateLiveShopStatus } from '../utils/shopHours';

interface ChithaModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  activeStore: StoreInfo;
  catalog: Product[];
  stockMatrix: StockMatrix;
  getStockQty: StockQtyResolver;
  getUnitConfig: UnitConfigResolver;
  storeDistances: Record<StoreId, number>;
  initialTranscript?: string;
  onClearInitialTranscript?: () => void;
  onAddItemsToStore: (
    storeId: StoreId,
    items: { productId: string; quantity: number }[],
    switchStoreAndReplace?: boolean
  ) => void;
  isShopClosed?: boolean;
  stores?: StoreInfo[];
  shopOwnerships?: Partial<Record<StoreId, ShopOwnershipDoc>>;
}

const SPEECH_LANGS: { code: SpeechLang; label: string }[] = [
  { code: 'en-IN', label: 'EN' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ' },
  { code: 'hi-IN', label: 'हिन्दी' },
];

const SUPPORTED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);
const SUPPORTED_IMAGE_EXTENSION = /\.(heic|heif|jpe?g|png|webp)$/i;

export const ChithaModal: React.FC<ChithaModalProps> = ({
  isOpen,
  onClose,
  lang,
  activeStore,
  catalog,
  stockMatrix,
  getStockQty,
  getUnitConfig,
  storeDistances,
  initialTranscript,
  onClearInitialTranscript,
  onAddItemsToStore,
  isShopClosed = false,
  stores = STORES,
  shopOwnerships,
}) => {
  const [chithaText, setChithaText] = useState<string>('');
  const [reviewedItems, setReviewedItems] = useState<ReviewedListItem[]>([]);
  const [speechLang, setSpeechLang] = useState<SpeechLang>(
    lang === 'kn' ? 'kn-IN' : 'en-IN'
  );

  // Image upload & camera capture state
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string>('image/jpeg');
  const [imageLabel, setImageLabel] = useState<string | null>(null);
  const [isScanningImage, setIsScanningImage] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isOpeningCamera, setIsOpeningCamera] = useState(false);
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestIdRef = useRef(0);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const ocrAbortControllerRef = useRef<AbortController | null>(null);

  // Sync default speech lang when UI language toggles
  useEffect(() => {
    setSpeechLang((prev) =>
      prev === 'hi-IN' ? 'hi-IN' : lang === 'kn' ? 'kn-IN' : 'en-IN'
    );
  }, [lang]);

  // Helper to merge parsed lines into reviewed items (canonical base units)
  const appendLinesToReview = (entries: ChithaInputEntry[]) => {
    if (entries.length === 0) return;
    const newlyParsed = buildReviewedItemsFromLines(entries, catalog, getUnitConfig);
    setReviewedItems((prev) => {
      const next = [...prev];
      for (const item of newlyParsed) {
        if (item.product) {
          const existingIdx = next.findIndex(
            (x) => x.product?.id === item.product?.id
          );
          if (existingIdx >= 0) {
            next[existingIdx] = {
              ...next[existingIdx],
              quantity: next[existingIdx].quantity + item.quantity,
            };
            continue;
          }
        }
        next.push(item);
      }
      return next;
    });
  };

  // Load spoken transcript if opened via navbar mic
  useEffect(() => {
    if (isOpen && initialTranscript && initialTranscript.trim()) {
      const lines = splitSpokenOrTypedList(initialTranscript);
      setChithaText((prev) =>
        prev ? `${prev}\n${lines.join('\n')}` : lines.join('\n')
      );
      appendLinesToReview(lines.map((rawLine) => ({ rawLine })));
      onClearInitialTranscript?.();
    }
  }, [isOpen, initialTranscript, onClearInitialTranscript]);

  // Voice recognition hook (requests mic permission ONLY when clicked)
  const voice = useVoiceRecognition({
    speechLang,
    onFinalTranscript: (transcript) => {
      const lines = splitSpokenOrTypedList(transcript);
      if (lines.length === 0) return;
      setChithaText((prev) =>
        prev.trim() ? `${prev.trim()}\n${lines.join('\n')}` : lines.join('\n')
      );
      appendLinesToReview(lines.map((rawLine) => ({ rawLine })));
    },
  });

  // Clean up camera stream whenever modal closes or camera stops
  const stopCameraStream = useCallback(() => {
    cameraRequestIdRef.current += 1;
    setIsOpeningCamera(false);
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    setIsCameraReady(false);
    setIsCameraOpen(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCameraStream();
      voice.stopListening();
      ocrAbortControllerRef.current?.abort();
    }
  }, [isOpen, stopCameraStream, voice.stopListening]);

  useEffect(
    () => () => {
      cameraRequestIdRef.current += 1;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      ocrAbortControllerRef.current?.abort();
    },
    []
  );

  // Attach MediaStream to <video> element once camera view opens
  useEffect(() => {
    if (!isCameraOpen) return;

    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) {
      setCameraError('Camera preview could not start. Close it and try again.');
      setIsCameraOpen(false);
      return;
    }

    video.srcObject = stream;
    void video.play().catch(() => {
      if (streamRef.current === stream) {
        setCameraError(
          'Camera opened but the preview could not start. Close the camera and try again.'
        );
      }
    });

    return () => {
      video.pause();
      if (video.srcObject === stream) {
        video.srcObject = null;
      }
    };
  }, [isCameraOpen]);

  const analysis = useMemo(
    () =>
      evaluateReviewedItems(
        reviewedItems,
        activeStore.id,
        stockMatrix,
        storeDistances,
        getStockQty,
        stores
      ),
    [reviewedItems, activeStore.id, stockMatrix, storeDistances, getStockQty, stores]
  );

  if (!isOpen) return null;

  // Run OCR against server-side /api/ocr-chitha (Gemini Vision with automatic fallback & weight extraction)
  const runImageOcr = async (
    dataUrl: string,
    mimeType: string,
    label: string
  ) => {
    ocrAbortControllerRef.current?.abort();
    const controller = new AbortController();
    ocrAbortControllerRef.current = controller;
    setImagePreviewUrl(dataUrl);
    setImageMimeType(mimeType);
    setImageLabel(label);
    setOcrError(null);
    setIsScanningImage(true);

    try {
      const catalogHints = catalog.map((p) => `${p.nameEn} (${p.nameKn})`);
      const res = await fetch('/api/ocr-chitha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          catalogHints,
        }),
        signal: controller.signal,
      });
      const rawText = (await res.text()).trim();
      let payload: {
        items?: Array<{
          rawText?: string;
          itemName?: string;
          quantityValue?: number;
          quantityUnit?: string;
          quantity?: number;
        } | null>;
        error?: string;
      } | null = null;

      if (rawText.startsWith('{')) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = null;
        }
      }

      if (!res.ok || !payload) {
        setOcrError(
          payload?.error ||
            'Could not read grocery list image right now. Please try again.'
        );
        return;
      }

      const extracted = (payload.items ?? []).filter(
        (item): item is NonNullable<typeof item> & { itemName: string } =>
          Boolean(
            item &&
              typeof item.itemName === 'string' &&
              item.itemName.trim()
          )
      );
      if (extracted.length === 0) {
        setOcrError(
          lang === 'kn'
            ? 'ಚಿತ್ರದಲ್ಲಿ ಯಾವುದೇ ದಿನಸಿ ಪಟ್ಟಿ ಕಂಡುಬಂದಿಲ್ಲ. ದಯವಿಟ್ಟು ಸ್ಪಷ್ಟವಾದ ಫೋಟೋ ತೆಗೆಯಿರಿ.'
            : 'No readable grocery items were found in this image. Please try a clearer photo.'
        );
        return;
      }

      const textLines = extracted.map((i) => {
        const quantity = [i.quantityValue, i.quantity].find(
          (value) => Number.isFinite(value) && (value ?? 0) > 0
        );
        const val = quantity ?? 1;
        const unit = typeof i.quantityUnit === 'string' ? i.quantityUnit.trim() : '';
        if (unit) return `${i.itemName} – ${val} ${unit}`;
        return val > 1 ? `${i.itemName} – ${val}` : i.itemName;
      });
      setChithaText((prev) =>
        prev.trim()
          ? `${prev.trim()}\n${textLines.join('\n')}`
          : textLines.join('\n')
      );
      appendLinesToReview(
        extracted.map((i) => ({
          rawLine: i.itemName.trim() || i.rawText?.trim() || 'Unrecognized item',
          quantityValue:
            [i.quantityValue, i.quantity].find(
              (value) => Number.isFinite(value) && (value ?? 0) > 0
            ) ?? 1,
          quantityUnit: typeof i.quantityUnit === 'string' ? i.quantityUnit : '',
        }))
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setOcrError(
        lang === 'kn'
          ? 'ಸರ್ವರ್ ಸಂಪರ್ಕದಲ್ಲಿ ದೋಷವಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.'
          : 'Network error while reading the image. Please check your connection and retry.'
      );
    } finally {
      if (ocrAbortControllerRef.current === controller) {
        ocrAbortControllerRef.current = null;
        setIsScanningImage(false);
      }
    }
  };

  const handleImageFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    stopCameraStream();
    setCameraError(null);
    const mimeType = file.type.toLowerCase();
    if (
      !SUPPORTED_IMAGE_MIMES.has(mimeType) &&
      !SUPPORTED_IMAGE_EXTENSION.test(file.name)
    ) {
      setOcrError('Please select a valid image file (JPG, PNG, WebP, or HEIC).');
      return;
    }
    if (file.size === 0) {
      setOcrError('The selected image is empty. Please choose another image.');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setOcrError('Image file is too large (max 20 MB).');
      return;
    }

    setOcrError(null);
    setIsScanningImage(true);
    try {
      const processed = await preprocessImageForOcr(file);
      if (!isOpenRef.current) {
        setIsScanningImage(false);
        return;
      }
      await runImageOcr(processed.dataUrl, processed.mimeType, file.name);
    } catch (err) {
      setIsScanningImage(false);
      setOcrError(
        err instanceof Error
          ? err.message
          : 'Could not prepare image for reading. Please try another photo.'
      );
    }
  };

  const handleOpenCamera = async () => {
    setCameraError(null);
    setOcrError(null);
    if (!isOpenRef.current) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Live camera preview requires a secure, supported browser. Opening the device camera picker instead.'
      );
      cameraInputRef.current?.click();
      return;
    }

    if (isOpeningCamera) return;
    const requestId = ++cameraRequestIdRef.current;
    setIsOpeningCamera(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      if (requestId !== cameraRequestIdRef.current || !isOpenRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (stream.getVideoTracks().length === 0) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('No camera track was returned.');
      }

      streamRef.current = stream;
      setIsCameraReady(false);
      setIsCameraOpen(true);
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : '';
      if (requestId === cameraRequestIdRef.current) {
        const cameraErrors: Record<string, string> = {
          NotAllowedError:
            'Camera access is blocked. Allow it in your browser or device settings, or use Upload Image.',
          PermissionDeniedError:
            'Camera access is blocked. Allow it in your browser or device settings, or use Upload Image.',
          SecurityError:
            'Camera access is blocked by browser security settings. Use HTTPS or upload an image.',
          NotFoundError:
            'No camera was found on this device. Please use Upload Image.',
          DevicesNotFoundError:
            'No camera was found on this device. Please use Upload Image.',
          NotReadableError:
            'The camera is busy in another app. Close that app and try again.',
          TrackStartError:
            'The camera is busy in another app. Close that app and try again.',
          OverconstrainedError:
            'The camera could not use the requested settings. Please retry or upload an image.',
          AbortError: 'Camera startup was interrupted. Please try again.',
        };
        setCameraError(
          cameraErrors[name] ??
            'Could not start the camera. Check that it is connected and not in use, or use Upload Image.'
        );
      }
    } finally {
      if (requestId === cameraRequestIdRef.current) {
        setIsOpeningCamera(false);
      }
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !isCameraReady || video.videoWidth === 0) {
      setCameraError('Camera preview is not ready yet. Wait a moment and try again.');
      return;
    }

    try {
      const maxDim = 1600;
      const scale = Math.min(
        1,
        maxDim / Math.max(video.videoWidth, video.videoHeight)
      );
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not prepare the photo for reading.');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      if (!dataUrl.startsWith('data:image/jpeg;base64,')) {
        throw new Error('Could not encode the captured photo.');
      }
      setCameraError(null);
      stopCameraStream();
      void runImageOcr(dataUrl, 'image/jpeg', 'Camera Photo');
    } catch {
      setCameraError(
        'Could not capture this photo. Keep the camera open and try again, or use Upload Image.'
      );
    }
  };

  const handleParseTypedText = (text: string) => {
    setChithaText(text);
    const lines = splitSpokenOrTypedList(text);
    setReviewedItems(
      buildReviewedItemsFromLines(
        lines.map((rawLine) => ({ rawLine })),
        catalog,
        getUnitConfig
      )
    );
  };

  const handleStepMatchedQty = (uid: string, direction: 1 | -1) => {
    setReviewedItems((prev) =>
      prev
        .map((item) => {
          if (item.uid !== uid || !item.product) return item;
          const unitCfg = getUnitConfig(item.product);
          const nextQty = item.quantity + direction * unitCfg.stepBaseQty;
          if (nextQty < unitCfg.minOrderBaseQty) {
            return { ...item, quantity: 0 };
          }
          return { ...item, quantity: nextQty };
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const handleRemoveItem = (uid: string) => {
    setReviewedItems((prev) => prev.filter((item) => item.uid !== uid));
  };

  const handleFixUnmatchedText = (uid: string, correctedText: string) => {
    const parsed = parseLineQuantity(correctedText);
    const matchedProduct = matchSingleQueryToProduct(parsed.cleaned, catalog);
    setReviewedItems((prev) => {
      const target = prev.find((i) => i.uid === uid);
      if (matchedProduct && target) {
        const unitCfg = getUnitConfig(matchedProduct);
        const baseQty = parseRequestedQuantityToBaseQty(
          parsed.qtyUnit ? parsed.qtyValue : target.requestedValue ?? parsed.qtyValue,
          parsed.qtyUnit || target.requestedUnit || '',
          unitCfg
        );
        const existingIdx = prev.findIndex(
          (i) => i.product?.id === matchedProduct.id && i.uid !== uid
        );
        if (existingIdx >= 0) {
          return prev
            .map((i, idx) =>
              idx === existingIdx
                ? { ...i, quantity: i.quantity + baseQty }
                : i
            )
            .filter((i) => i.uid !== uid);
        }
        return prev.map((i) =>
          i.uid === uid
            ? {
                ...i,
                rawLine: correctedText,
                quantity: baseQty,
                product: matchedProduct,
              }
            : i
        );
      }
      return prev.map((i) =>
        i.uid === uid ? { ...i, rawLine: correctedText } : i
      );
    });
  };

  const handleAssignUnmatchedToProduct = (uid: string, productId: string) => {
    const prod = catalog.find((p) => p.id === productId);
    if (!prod) return;
    const unitCfg = getUnitConfig(prod);
    setReviewedItems((prev) => {
      const target = prev.find((i) => i.uid === uid);
      if (!target) return prev;
      const baseQty = parseRequestedQuantityToBaseQty(
        target.requestedValue ?? 1,
        target.requestedUnit ?? '',
        unitCfg
      );
      const existingIdx = prev.findIndex(
        (i) => i.product?.id === prod.id && i.uid !== uid
      );
      if (existingIdx >= 0) {
        return prev
          .map((i, idx) =>
            idx === existingIdx
              ? { ...i, quantity: i.quantity + baseQty }
              : i
          )
          .filter((i) => i.uid !== uid);
      }
      return prev.map((i) =>
        i.uid === uid
          ? { ...i, product: prod, rawLine: prod.nameEn, quantity: baseQty }
          : i
      );
    });
  };

  const pricedAvailableItems = analysis.matched.filter((i) => {
    if (!i.product) return false;
    if (i.product.priceUnavailable || i.product.price <= 0) return false;
    if (!stockMatrix[i.product.id]?.[activeStore.id]) return false;
    return getStockQty(i.product.id, activeStore.id) >= i.quantity;
  });

  const handleAddAvailableToCurrentShop = () => {
    if (isShopClosed) return;
    const available = pricedAvailableItems.map((i) => ({
      productId: i.product!.id,
      quantity: i.quantity,
    }));
    if (available.length === 0) return;
    onAddItemsToStore(activeStore.id, available, false);
    onClose();
  };

  const handleSwitchAndAddComplete = (altShop: StoreInfo) => {
    const allMatched = analysis.matched
      .filter((i) => i.product)
      .map((i) => ({ productId: i.product!.id, quantity: i.quantity }));
    if (allMatched.length === 0) return;
    onAddItemsToStore(altShop.id, allMatched, true);
    onClose();
  };

  const openAlternativeShops = analysis.completeAlternativeShops.filter((s) => {
    if (!shopOwnerships) return true;
    return evaluateLiveShopStatus(s, shopOwnerships[s.id]).isOpen;
  });
  const bestCompleteAltShop = openAlternativeShops[0] ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F241F]/28 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Upload Chitha grocery list"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#E7E1D3] bg-[#FCFBF7] shadow-[0_24px_60px_-20px_rgba(31,36,31,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header (preserved exact theme) */}
        <div
          className="flex items-start justify-between gap-4 border-b border-[#ECE7DC] px-6 py-4"
          style={{ backgroundColor: activeStore.washHex }}
        >
          <div className="flex items-start gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white shadow-2xs"
              style={{ color: activeStore.accentHex }}
            >
              <FileText className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1F241F]">
                {lang === 'kn'
                  ? 'ದಿನಸಿ ಚೀಟಿ — ಧ್ವನಿ, ಫೋಟೋ ಅಥವಾ ಪಟ್ಟಿ'
                  : 'Chitha Grocery List — Voice, Photo, or Text'}
              </h2>
              <p className="mt-0.5 text-xs text-[#4D524C]">
                {lang === 'kn'
                  ? `${activeStore.nameKn} ನಲ್ಲಿ ಸ್ಟಾಕ್ ಪರಿಶೀಲಿಸಿ. ತೂಕ/ಪ್ರಮಾಣ (ಗ್ರಾಂ, ಕೆಜಿ, ಲೀ) ಸಹ ಗುರುತಿಸಲಾಗುತ್ತದೆ.`
                  : `Checking live stock at ${activeStore.nameEn} including weights & units (g, kg, ml, L, pcs).`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Chitha modal"
            className="rounded-full bg-white/80 p-2 text-[#4E534D] transition-colors hover:bg-white hover:text-[#1F241F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-6 soft-scroll md:grid-cols-2">
          {/* Left Column: Voice Typing + Upload Image + Take Photo + Text Area */}
          <div className="flex flex-col gap-3">
            {/* Voice Typing Controls */}
            <div className="rounded-2xl border border-[#ECE7DC] bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={voice.toggleListening}
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap"
                    style={
                      voice.isListening
                        ? {
                            backgroundColor: '#B84A27',
                            color: '#FFFFFF',
                          }
                        : {
                            backgroundColor: activeStore.washHex,
                            color: activeStore.accentHex,
                            border: `1px solid ${activeStore.borderHex}`,
                          }
                    }
                  >
                    {voice.isListening ? (
                      <>
                        <MicOff className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'kn' ? 'ನಿಲ್ಲಿಸಿ' : 'Stop Listening'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'kn' ? 'ಧ್ವನಿ ಟೈಪಿಂಗ್' : 'Voice Typing'}
                        </span>
                      </>
                    )}
                  </button>
                </div>

                {/* Speech Language Switcher: EN / ಕನ್ನಡ / हिन्दी */}
                <div
                  className="inline-flex items-center rounded-full border border-[#E5DFD3] bg-[#F8F5EE] p-0.5 text-[11px] font-semibold"
                  role="group"
                  aria-label="Voice typing language"
                >
                  {SPEECH_LANGS.map((sl) => (
                    <button
                      key={sl.code}
                      type="button"
                      onClick={() => setSpeechLang(sl.code)}
                      className={`rounded-full px-2.5 py-1 transition-all ${
                        speechLang === sl.code
                          ? 'bg-white text-[#1F241F] shadow-2xs'
                          : 'text-[#6B7069]'
                      }`}
                    >
                      {sl.label}
                    </button>
                  ))}
                </div>
              </div>

              {voice.isListening && (
                <p className="mt-2 text-xs text-[#236B48]">
                  {voice.interimText
                    ? `“${voice.interimText}”`
                    : lang === 'kn'
                      ? 'ಈಗ ಮಾತನಾಡಿ... (ಉದಾ: ಸೋನಾ ಮಸೂರಿ ಅಕ್ಕಿ 2 ಕೆಜಿ, ತೊಗರಿ ಬೇಳೆ 500 ಗ್ರಾಂ)'
                      : 'Listening... Speak items & weights (e.g. "Rice 2 kg, Toor Dal 500 g")'}
                </p>
              )}

              {voice.error && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-[#B84A27]">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{voice.error}</span>
                </p>
              )}
            </div>

            {/* Image Upload & Take Photo Controls */}
            <div className="rounded-2xl border border-[#ECE7DC] bg-white p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isScanningImage}
                  onClick={() => {
                    stopCameraStream();
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E2DACA] bg-[#FCFBF7] px-3 py-2 text-xs font-semibold text-[#1F241F] transition-colors hover:bg-[#F8F5EE] disabled:opacity-50 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5 text-[#236B48]" />
                  <span>
                    {lang === 'kn' ? 'ಚಿತ್ರ ಅಪ್‌ಲೋಡ್' : 'Upload Image'}
                  </span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                  onChange={handleImageFileUpload}
                  className="hidden"
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  capture="environment"
                  onChange={handleImageFileUpload}
                  className="hidden"
                />

                <button
                  type="button"
                  disabled={isScanningImage || isOpeningCamera}
                  onClick={() => {
                    if (isCameraOpen) stopCameraStream();
                    else void handleOpenCamera();
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E2DACA] bg-[#FCFBF7] px-3 py-2 text-xs font-semibold text-[#1F241F] transition-colors hover:bg-[#F8F5EE] disabled:opacity-50 whitespace-nowrap"
                >
                  {isOpeningCamera ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#236B48]" />
                  ) : (
                    <Camera className="h-3.5 w-3.5 text-[#236B48]" />
                  )}
                  <span>
                    {isOpeningCamera
                      ? lang === 'kn'
                        ? 'ಕ್ಯಾಮೆರಾ ತೆರೆಯಲಾಗುತ್ತಿದೆ...'
                        : 'Opening Camera...'
                      : isCameraOpen
                      ? lang === 'kn'
                        ? 'ಕ್ಯಾಮೆರಾ ಮುಚ್ಚಿ'
                        : 'Close Camera'
                      : lang === 'kn'
                        ? 'ಫೋಟೋ ತೆಗೆಯಿರಿ'
                        : 'Take Photo'}
                  </span>
                </button>
              </div>

              {/* Live Camera Capture View */}
              {isCameraOpen && (
                <div className="mt-3 overflow-hidden rounded-xl border border-[#ECE7DC] bg-[#FAF7F0]">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    onCanPlay={() => setIsCameraReady(true)}
                    onError={() => {
                      setIsCameraReady(false);
                      setCameraError(
                        'Camera preview failed. Close the camera and try again, or use Upload Image.'
                      );
                    }}
                    className="h-44 w-full object-cover"
                  />
                  <div className="flex items-center justify-between gap-2 bg-[#F8F5EE] px-3 py-2">
                    <span className="text-[11px] text-[#5F645E]">
                      {!isCameraReady
                        ? lang === 'kn'
                          ? 'ಕ್ಯಾಮೆರಾ ಚಿತ್ರಕ್ಕಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ...'
                          : 'Waiting for camera preview...'
                        : lang === 'kn'
                        ? 'ನಿಮ್ಮ ಚೀಟಿಯನ್ನು ಸ್ಪಷ್ಟವಾಗಿ ಕ್ಯಾಮೆರಾ ಮುಂದೆ ಹಿಡಿಯಿರಿ'
                        : 'Hold handwritten or printed list steady'}
                    </span>
                    <button
                      type="button"
                      onClick={handleCapturePhoto}
                      disabled={!isCameraReady || isScanningImage}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                      style={{
                        backgroundColor: activeStore.accentHex,
                        opacity: isCameraReady ? 1 : 0.6,
                      }}
                    >
                      <Camera className="h-3.5 w-3.5" />
                      <span>{lang === 'kn' ? 'ಸೆರೆಹಿಡಿಯಿರಿ' : 'Capture'}</span>
                    </button>
                  </div>
                </div>
              )}

              {cameraError && (
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#B84A27]">
                  <p className="flex min-w-0 flex-1 items-start gap-1.5">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{cameraError}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      stopCameraStream();
                      cameraInputRef.current?.click();
                    }}
                    className="shrink-0 font-semibold underline underline-offset-2"
                  >
                    {lang === 'kn' ? 'ಸಾಧನ ಕ್ಯಾಮೆರಾ ಬಳಸಿ' : 'Use device camera'}
                  </button>
                </div>
              )}

              {/* Uploaded / Captured List Preview + OCR Status */}
              {imagePreviewUrl && (
                <div className="mt-3 flex items-center gap-3 rounded-xl border border-[#EFEAE0] bg-[#FCFBF7] p-2">
                  <img
                    src={imagePreviewUrl}
                    alt="Uploaded grocery list"
                    className="h-14 w-14 shrink-0 rounded-lg border border-[#ECE7DC] object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#1F241F]">
                      {imageLabel ?? 'Grocery list image'}
                    </p>
                    {isScanningImage ? (
                      <p className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#236B48]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>
                          {lang === 'kn'
                            ? 'ಪಟ್ಟಿ ಮತ್ತು ತೂಕವನ್ನು ಓದಲಾಗುತ್ತಿದೆ...'
                            : 'Reading grocery items & weights...'}
                        </span>
                      </p>
                    ) : ocrError ? (
                      <button
                        type="button"
                        onClick={() =>
                          void runImageOcr(
                            imagePreviewUrl,
                            imageMimeType,
                            imageLabel ?? 'Grocery list image'
                          )
                        }
                        className="mt-1 inline-flex items-center gap-1 rounded-md bg-[#EAF5EE] px-2 py-0.5 text-[11px] font-semibold text-[#236B48] hover:bg-[#dceee2]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>{lang === 'kn' ? 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ' : 'Retry Photo'}</span>
                      </button>
                    ) : (
                      <p className="mt-0.5 text-[11px] text-[#5F645E]">
                        {lang === 'kn'
                          ? 'ಬಲಭಾಗದಲ್ಲಿ ಗುರುತಿಸಿದ ವಸ್ತುಗಳನ್ನು ಪರಿಶೀಲಿಸಿ'
                          : 'Review recognized items & weights on the right'}
                      </p>
                    )}
                  </div>
                  {!isScanningImage && (
                    <button
                      type="button"
                      onClick={() => {
                        setImagePreviewUrl(null);
                        setImageLabel(null);
                        setOcrError(null);
                      }}
                      aria-label="Remove preview image"
                      className="rounded-full p-1 text-[#7A7E77] hover:bg-[#F3EFE6]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {ocrError && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-[#B84A27]">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{ocrError}</span>
                </p>
              )}
            </div>

            {/* Typed / Pasted Grocery List Input */}
            <div className="flex flex-1 flex-col">
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="chitha-textarea"
                  className="text-[11px] font-semibold uppercase tracking-wider text-[#666B64]"
                >
                  {lang === 'kn'
                    ? 'ಅಥವಾ ಪಟ್ಟಿ ಟೈಪ್ ಮಾಡಿ (EN / ಕನ್ನಡ / हिन्दी)'
                    : 'Or Type / Paste List (with weights e.g. 500 g, 2 kg)'}
                </label>
                {chithaText && (
                  <button
                    type="button"
                    onClick={() => {
                      setChithaText('');
                      setReviewedItems([]);
                      setImagePreviewUrl(null);
                      setOcrError(null);
                    }}
                    className="text-[11px] font-semibold text-[#7A7E77] hover:text-[#1F241F]"
                  >
                    {lang === 'kn' ? 'ಅಳಿಸಿ' : 'Clear all'}
                  </button>
                )}
              </div>

              <textarea
                id="chitha-textarea"
                value={chithaText}
                onChange={(e) => handleParseTypedText(e.target.value)}
                rows={5}
                placeholder={
                  lang === 'kn'
                    ? 'ಪ್ರತಿ ಸಾಲಿನಲ್ಲಿ ಒಂದು ವಸ್ತು:\nಸೋನಾ ಮಸೂರಿ ಅಕ್ಕಿ - 2 ಕೆಜಿ\nತೊಗರಿ ಬೇಳೆ - 500 ಗ್ರಾಂ\nಬೆಲ್ಲ - 1 ಕೆಜಿ'
                    : 'Type one item per line with weight or quantity:\nSona Masoori Rice - 2 kg\nToor Dal - 500 g\nMustard Seeds - 250 g'
                }
                className="w-full flex-1 resize-none rounded-2xl border border-[#E5DFD3] bg-white p-3 text-sm leading-relaxed text-[#1F241F] placeholder:text-[#989C94] focus:border-[#236B48] focus:outline-none focus:ring-2 focus:ring-[#236B48]/10"
              />

              {/* Quick Sample Chithas */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[#7A7E77]">
                  {lang === 'kn' ? 'ಮಾದರಿ:' : 'Samples:'}
                </span>
                {SAMPLE_CHITHAS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleParseTypedText(sample.text)}
                    className="rounded-lg border border-[#E5DFD3] bg-[#F8F5EE] px-2.5 py-1 text-[11px] font-semibold text-[#3C413B] transition-colors hover:bg-[#EFEAE0]"
                  >
                    {lang === 'kn' ? sample.titleKn : sample.titleEn}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Review Matched Catalogue Items & Separate Unmatched Items */}
          <div className="flex flex-col rounded-2xl border border-[#ECE7DC] bg-white p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#F2EDE3] pb-2.5">
              <h3 className="text-sm font-semibold text-[#1F241F]">
                {lang === 'kn'
                  ? 'ಗುರುತಿಸಿದ ವಸ್ತುಗಳ ಪರಿಶೀಲನೆ'
                  : 'Review Recognized Items'}
              </h3>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tabular-nums">
                <span className="rounded-full bg-[#EAF5EE] px-2 py-0.5 text-[#236B48]">
                  {analysis.matched.length}{' '}
                  {lang === 'kn' ? 'ಹೊಂದಾಣಿಕೆ' : 'matched'}
                </span>
                {analysis.unmatched.length > 0 && (
                  <span className="rounded-full bg-[#FDF0EB] px-2 py-0.5 text-[#B84A27]">
                    {analysis.unmatched.length}{' '}
                    {lang === 'kn' ? 'ಪರಿಶೀಲಿಸಿ' : 'unmatched'}
                  </span>
                )}
              </div>
            </div>

            {reviewedItems.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-10 text-center text-xs text-[#7E837B]">
                <FileText className="mb-2 h-7 w-7 opacity-40" />
                {lang === 'kn'
                  ? 'ಧ್ವನಿ ಟೈಪಿಂಗ್, ಚಿತ್ರ ಅಪ್‌ಲೋಡ್, ಫೋಟೋ ಅಥವಾ ಪಟ್ಟಿ ಬಳಸಿ ವಸ್ತುಗಳನ್ನು ಸೇರಿಸಿ.'
                  : 'Use Voice Typing, Upload Image, Take Photo, or type your list on the left to review items here.'}
              </div>
            ) : (
              <div className="flex-1 space-y-3 overflow-y-auto pr-1 soft-scroll max-h-[340px]">
                {/* Matched Items Section */}
                {analysis.matched.length > 0 && (
                  <ul className="space-y-2">
                    {analysis.matched.map((item) => {
                      const prod = item.product!;
                      const unitCfg = getUnitConfig(prod);
                      const availBase = getStockQty(prod.id, activeStore.id);
                      const inStockHere =
                        Boolean(stockMatrix[prod.id]?.[activeStore.id]) &&
                        availBase >= item.quantity;
                      const isUnpriced =
                        Boolean(prod.priceUnavailable) || prod.price <= 0;
                      const linePrice = isUnpriced
                        ? 0
                        : computeLinePrice(item.quantity, prod.price, unitCfg);
                      const qtyDisplay = formatBaseQty(item.quantity, unitCfg, lang);

                      return (
                        <li
                          key={item.uid}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#F0EBE1] bg-[#FCFBF7] px-2.5 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#F0EBE1] bg-white p-1">
                              <ProductImage
                                src={prod.image}
                                alt={prod.nameEn}
                                fallbackIconClassName="h-4 w-4 text-[#9EA29A]"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-[#1F241F]">
                                {lang === 'kn' ? prod.nameKn : prod.nameEn}
                              </p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                                {isUnpriced ? (
                                  <span className="font-bold uppercase tracking-wide text-[#B84A27]">
                                    {lang === 'kn' ? 'ಸ್ಟಾಕ್ ಇಲ್ಲ' : 'OUT OF STOCK'}
                                  </span>
                                ) : (
                                  <>
                                    <span className="font-semibold text-[#1F241F]">
                                      ₹{linePrice}
                                    </span>
                                    <span className="text-[#5F645E]">
                                      ({formatPricePerUnit(prod.price, unitCfg, lang)})
                                    </span>
                                  </>
                                )}
                                {!isUnpriced && (
                                  <span
                                    className={
                                      inStockHere
                                        ? 'font-semibold text-[#236B48]'
                                        : 'font-semibold text-[#B84A27]'
                                    }
                                  >
                                    •{' '}
                                    {inStockHere
                                      ? lang === 'kn'
                                        ? 'ಲಭ್ಯ'
                                        : 'In Stock'
                                      : availBase > 0
                                        ? `Only ${formatBaseQty(availBase, unitCfg, lang)}`
                                        : lang === 'kn'
                                          ? 'ಸ್ಟಾಕ್ ಇಲ್ಲ'
                                          : 'OUT OF STOCK'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="inline-flex items-center rounded-lg border border-[#ECE7DC] bg-white p-0.5">
                              <button
                                type="button"
                                onClick={() => handleStepMatchedQty(item.uid, -1)}
                                aria-label="Decrease quantity"
                                className="flex h-6 w-6 items-center justify-center rounded-md text-[#1F241F] hover:bg-[#F8F5EE]"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="min-w-[46px] px-1 text-center text-[11px] font-bold tabular-nums whitespace-nowrap">
                                {qtyDisplay}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleStepMatchedQty(item.uid, 1)}
                                aria-label="Increase quantity"
                                className="flex h-6 w-6 items-center justify-center rounded-md text-white"
                                style={{ backgroundColor: activeStore.accentHex }}
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.uid)}
                              aria-label="Remove item"
                              className="rounded-lg p-1 text-[#8A8E86] hover:bg-[#FDF0EB] hover:text-[#B84A27]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {/* Unmatched Items Shown Separately for Correction */}
                {analysis.unmatched.length > 0 && (
                  <div className="rounded-xl border border-[#F2D4C8] bg-[#FDF0EB]/65 p-3">
                    <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#8E3519]">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#B84A27]" />
                      <span>
                        {lang === 'kn'
                          ? 'ಗುರುತಿಸಲಾಗದ ವಸ್ತುಗಳು — ತಿದ್ದುಪಡಿ ಮಾಡಿ ಅಥವಾ ಆಯ್ಕೆಮಾಡಿ (ತಪ್ಪಾಗಿ ಬುಟ್ಟಿಗೆ ಸೇರಿಸುವುದಿಲ್ಲ)'
                          : 'Unmatched items — edit or pick from catalogue (not added automatically)'}
                      </span>
                    </p>
                    <div className="space-y-2">
                      {analysis.unmatched.map((item) => (
                        <div
                          key={item.uid}
                          className="flex flex-col gap-1.5 rounded-lg border border-[#F2D4C8] bg-white p-2"
                        >
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={item.rawLine}
                              onChange={(e) =>
                                handleFixUnmatchedText(item.uid, e.target.value)
                              }
                              aria-label="Edit unmatched grocery item"
                              className="flex-1 rounded-md border border-[#E5DFD3] bg-[#FCFBF7] px-2 py-1 text-xs text-[#1F241F] focus:border-[#236B48] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.uid)}
                              aria-label="Remove unmatched item"
                              className="rounded-md p-1 text-[#8A8E86] hover:text-[#B84A27]"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) {
                                handleAssignUnmatchedToProduct(
                                  item.uid,
                                  e.target.value
                                );
                              }
                            }}
                            className="w-full rounded-md border border-[#E5DFD3] bg-[#F8F5EE] px-2 py-1 text-[11px] font-medium text-[#474C47] focus:border-[#236B48] focus:outline-none"
                          >
                            <option value="">
                              {lang === 'kn'
                                ? 'ಅಥವಾ ಕ್ಯಾಟಲಾಗ್ ವಸ್ತು ಆಯ್ಕೆಮಾಡಿ...'
                                : 'Or match to a catalogue item...'}
                            </option>
                            {catalog.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.nameEn} ({p.nameKn}) —{' '}
                                {Boolean(p.priceUnavailable) || p.price <= 0
                                  ? lang === 'kn'
                                    ? 'ಸ್ಟಾಕ್ ಇಲ್ಲ'
                                    : 'OUT OF STOCK'
                                  : formatPricePerUnit(p.price, getUnitConfig(p), lang)}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Strict Single-Shop Whole-Basket Recommendation Notice */}
            {analysis.missingAtActiveIds.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#ECE7DC] bg-[#F8F5EE] p-3 text-xs">
                {bestCompleteAltShop ? (
                  <div className="space-y-1.5">
                    <p
                      className="flex items-center gap-1.5 font-semibold"
                      style={{ color: bestCompleteAltShop.accentHex }}
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {lang === 'kn'
                          ? `${bestCompleteAltShop.nameKn} ನಲ್ಲಿ ಸಂಪೂರ್ಣ ಪಟ್ಟಿ ಲಭ್ಯವಿದೆ!`
                          : `${bestCompleteAltShop.nameEn} can fulfil your entire list!`}
                      </span>
                    </p>
                    <p className="text-[11px] leading-relaxed text-[#585D57]">
                      {lang === 'kn'
                        ? `${activeStore.nameKn} ನಲ್ಲಿ ${analysis.missingAtActiveIds.length} ವಸ್ತುಗಳಿಲ್ಲ. ಆರ್ಡರ್ ವಿಭಜಿಸದೆ ಒಂದೇ ಅಂಗಡಿಯಿಂದ (${storeDistances[bestCompleteAltShop.id]} km) ಪೂರ್ಣಗೊಳಿಸಿ.`
                        : `${analysis.missingAtActiveIds.length} item(s) are out of stock or short at ${activeStore.nameEn}. Switch to ${bestCompleteAltShop.nameEn} (${storeDistances[bestCompleteAltShop.id]} km) so your entire order comes from one trusted shop.`}
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] leading-relaxed text-[#6B5038]">
                    {lang === 'kn'
                      ? `${activeStore.nameKn} ನಲ್ಲಿ ${analysis.missingAtActiveIds.length} ವಸ್ತುಗಳು ಸ್ಟಾಕ್‌ನಲ್ಲಿಲ್ಲ, ಮತ್ತು ಒಂದೇ ಹತ್ತಿರದ ಅಂಗಡಿಯಲ್ಲಿ ಎಲ್ಲಾ ವಸ್ತುಗಳು ಲಭ್ಯವಿಲ್ಲ. ಲಭ್ಯವಿರುವ ವಸ್ತುಗಳನ್ನು ಮಾತ್ರ ಸೇರಿಸಬಹುದು.`
                      : `${analysis.missingAtActiveIds.length} item(s) are currently out of stock or insufficient at ${activeStore.nameEn}, and no single nearby shop has all items at once. You can add the ${analysis.availableAtActiveCount} available item(s) or adjust the weights above.`}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer Actions (Strict Single-Shop Ordering) */}
        <div className="flex flex-col gap-2.5 border-t border-[#ECE7DC] bg-[#F8F5EE] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-[#5F645E] tabular-nums">
            {isShopClosed ? (
              <span className="font-semibold text-[#9E3C1D]">
                {lang === 'kn'
                  ? `${activeStore.nameKn} ಪ್ರಸ್ತುತ ಮುಚ್ಚಲಾಗಿದೆ — ಬುಟ್ಟಿಗೆ ಸೇರಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ`
                  : `${activeStore.nameEn} is currently closed — adding to cart is disabled`}
              </span>
            ) : (
              <span>
                {lang === 'kn'
                  ? `${activeStore.nameKn}: ${analysis.availableAtActiveCount}/${analysis.matched.length} ಲಭ್ಯ`
                  : `${activeStore.nameEn}: ${analysis.availableAtActiveCount} of ${analysis.matched.length} matched items in stock`}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {bestCompleteAltShop && (
              <button
                type="button"
                onClick={() => handleSwitchAndAddComplete(bestCompleteAltShop)}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-95 whitespace-nowrap"
                style={{ backgroundColor: bestCompleteAltShop.accentHex }}
              >
                <Store className="h-3.5 w-3.5" />
                <span>
                  {lang === 'kn'
                    ? `${bestCompleteAltShop.nameKn} ಗೆ ಬದಲಿಸಿ (ಎಲ್ಲಾ ${analysis.matched.length})`
                    : `Switch to ${bestCompleteAltShop.nameEn} (All ${analysis.matched.length})`}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={isShopClosed || pricedAvailableItems.length === 0}
              onClick={handleAddAvailableToCurrentShop}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              style={
                bestCompleteAltShop
                  ? {
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #DFD8C8',
                      color: '#1F241F',
                    }
                  : {
                      backgroundColor: activeStore.accentHex,
                      color: '#FFFFFF',
                    }
              }
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {isShopClosed
                  ? lang === 'kn'
                    ? 'ಅಂಗಡಿ ಮುಚ್ಚಲಾಗಿದೆ'
                    : 'Shop Closed'
                  : lang === 'kn'
                    ? `${activeStore.nameKn} ಬುಟ್ಟಿಗೆ ಸೇರಿಸಿ (${pricedAvailableItems.length})`
                    : `Add ${pricedAvailableItems.length} to ${activeStore.nameEn} Cart`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
