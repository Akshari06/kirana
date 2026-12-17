import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Languages,
  Loader2,
  Lock,
  LogIn,
  Mail,
  MapPin,
  Pencil,
  RotateCcw,
  ShieldCheck,
  ShoppingBasket,
  Store,
  User as UserIcon,
  UserPlus,
} from 'lucide-react';
import {
  Building2,
  Clock,
  Phone,
  PlusCircle,
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  CustomerProfile,
  Language,
  ShopRegistrationType,
  UserAccount,
  UserRole,
} from '../types';
import { StoreId } from '../data/stores';
import {
  FIREBASE_AUTH_PROVIDERS_URL,
  formatAuthError,
  loginWithEmailPassword,
  registerWithEmailPassword,
  requestPasswordResetEmail,
  signOutUser,
} from '../firebase';
import {
  AvailableRegistrationShop,
  bindOwnerShopIdOnce,
  checkShopRegistrationDuplicate,
  createUserAccountDoc,
  fetchAvailableRegistrationShops,
  fetchRegisteredShopLocations,
  getCustomerProfileDoc,
  getOwnerShopByUidOnce,
  getUserAccountDoc,
  RegisteredShopPin,
  registerShopOwnerWithShop,
  validateCustomerRegistrationOnServer,
} from '../services/kiranaDb';
import {
  SelectedShopLocation,
  ShopLocationMapPicker,
} from './ShopLocationMapPicker';
import { GoogleShopPlaceDetails } from '../services/googlePlacesService';

type AuthMode = 'login' | 'register' | 'forgot';

interface LoginPageProps {
  lang: Language;
  onToggleLang: () => void;
  onAuthenticated: (params: {
    user: User;
    account: UserAccount;
    customerProfile?: CustomerProfile;
  }) => void;
}

function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

function getPasswordStrength(password: string): {
  score: number;
  label: string;
  barColor: string;
} {
  if (!password) return { score: 0, label: '', barColor: 'bg-[#ECE7DC]' };
  let score = 0;
  if (password.length >= 8) score += 1;
  if (/[a-zA-Z]/.test(password) && /\d/.test(password)) score += 1;
  if (password.length >= 12 || /[^a-zA-Z0-9]/.test(password)) score += 1;

  if (score <= 1) {
    return { score: 1, label: 'Weak', barColor: 'bg-[#B84A27]' };
  }
  if (score === 2) {
    return { score: 2, label: 'Good', barColor: 'bg-[#C4821A]' };
  }
  return { score: 3, label: 'Strong', barColor: 'bg-[#236B48]' };
}

export const LoginPage: React.FC<LoginPageProps> = ({
  lang,
  onToggleLang,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [selectedRole, setSelectedRole] = useState<UserRole>('customer');

  // Shared form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [address, setAddress] = useState('');
  const [selectedShopId, setSelectedShopId] = useState<StoreId | ''>('');
  const [ownerRegType, setOwnerRegType] = useState<ShopRegistrationType>('new');
  const [existingShopMode, setExistingShopMode] = useState<'onboard' | 'claim'>('onboard');
  const [shopName, setShopName] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [shopArea, setShopArea] = useState('Gandhi Bazaar');
  const [shopAddress, setShopAddress] = useState('');
  const [shopSpecialty, setShopSpecialty] = useState('');
  const [shopOpeningTime, setShopOpeningTime] = useState('07:30');
  const [shopClosingTime, setShopClosingTime] = useState('21:30');
  const [shopDeliveryRadiusKm, setShopDeliveryRadiusKm] = useState<number>(3);
  const [shopLocation, setShopLocation] = useState<SelectedShopLocation>({
    lat: 13.9325,
    lng: 75.5648,
    formattedAddress: 'Gandhi Bazaar Main Rd, Shivamogga',
    area: 'Gandhi Bazaar',
    city: 'Shivamogga',
    confirmed: false,
  });
  const [customerLocation, setCustomerLocation] = useState<SelectedShopLocation>({
    lat: 13.9325,
    lng: 75.5648,
    formattedAddress: '',
    area: '',
    city: 'Shivamogga',
    confirmed: false,
  });
  const [registeredShopPins, setRegisteredShopPins] = useState<
    RegisteredShopPin[]
  >([]);
  const [fetchedGoogleShop, setFetchedGoogleShop] =
    useState<GoogleShopPlaceDetails | null>(null);
  const [ownerConfirmedFetchedShop, setOwnerConfirmedFetchedShop] =
    useState(false);
  const shopMapContainerRef = useRef<HTMLDivElement | null>(null);
  const shopDetailsFormRef = useRef<HTMLDivElement | null>(null);
  const shopNameInputRef = useRef<HTMLInputElement | null>(null);
  const shopPhoneInputRef = useRef<HTMLInputElement | null>(null);
  const [availableShops, setAvailableShops] = useState<
    AvailableRegistrationShop[]
  >([]);
  const [loadingShops, setLoadingShops] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Status & feedback
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mismatchTargetRole, setMismatchTargetRole] = useState<UserRole | null>(
    null
  );
  const [providerDisabled, setProviderDisabled] = useState(false);
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);

  const strength = useMemo(() => getPasswordStrength(password), [password]);

  // Detect immediate proximity or name conflict against existing registered KiranaSetu shops
  const nearbyDuplicateShopWarning = useMemo(() => {
    if (mode !== 'register' || selectedRole !== 'owner') return null;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const normalize = (val: string) =>
      val
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const candidateName = normalize(shopName || fetchedGoogleShop?.name || '');

    for (const s of registeredShopPins) {
      const dLat = toRad(s.lat - shopLocation.lat);
      const dLng = toRad(s.lng - shopLocation.lng);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(shopLocation.lat)) *
          Math.cos(toRad(s.lat)) *
          Math.sin(dLng / 2) ** 2;
      const distM = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const existingNorm = normalize(s.nameEn);
      const sameNameNearby =
        Boolean(candidateName && existingNorm) &&
        (candidateName === existingNorm ||
          (candidateName.length >= 6 &&
            (candidateName.includes(existingNorm) ||
              existingNorm.includes(candidateName)))) &&
        distM <= 250;

      if (distM <= 35 || sameNameNearby) {
        return {
          shopName: s.nameEn,
          distM: Math.max(1, Math.round(distM)),
          reason: sameNameNearby && distM > 35 ? 'name' : 'location',
        };
      }
    }
    return null;
  }, [
    mode,
    selectedRole,
    registeredShopPins,
    shopLocation.lat,
    shopLocation.lng,
    shopName,
    fetchedGoogleShop?.name,
  ]);

  const handleGoogleShopDetailsFetched = (details: GoogleShopPlaceDetails) => {
    setFetchedGoogleShop(details);
    setOwnerConfirmedFetchedShop(false);
    setErrorMsg(null);

    if (details.name.trim()) {
      setShopName(details.name.trim().slice(0, 80));
    }
    if (details.formattedAddress.trim()) {
      setShopAddress(details.formattedAddress.trim());
    }
    const resolvedArea = (details.area || details.city || '').trim();
    if (resolvedArea) {
      setShopArea(resolvedArea);
    }
    // Autofill real phone number from Google Maps when available; clear stale number if unavailable so owner enters manually
    if (details.phone && details.phone.trim()) {
      setShopPhone(details.phone.trim());
    } else {
      setShopPhone('');
    }
    if (
      details.openingTime &&
      details.closingTime &&
      details.openingTime !== details.closingTime
    ) {
      setShopOpeningTime(details.openingTime);
      setShopClosingTime(details.closingTime);
    }
    setShopLocation({
      lat: details.lat,
      lng: details.lng,
      placeId: details.placeId,
      selectedPlaceName: details.name,
      formattedAddress: details.formattedAddress,
      area: resolvedArea || shopLocation.area,
      city: details.city || shopLocation.city,
      confirmed: true,
    });
  };

  const handleClearFetchedGoogleShop = () => {
    setFetchedGoogleShop(null);
    setOwnerConfirmedFetchedShop(false);
  };

  const handleSelectDifferentMapLocation = () => {
    setFetchedGoogleShop(null);
    setOwnerConfirmedFetchedShop(false);
    setErrorMsg(null);
    shopMapContainerRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
  };

  const handleJumpToEditShopDetails = () => {
    shopDetailsFormRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
    window.setTimeout(() => {
      if (fetchedGoogleShop && !fetchedGoogleShop.phone && !shopPhone.trim()) {
        shopPhoneInputRef.current?.focus();
      } else {
        shopNameInputRef.current?.focus();
      }
    }, 220);
  };

  useEffect(() => {
    if (mode !== 'register' || selectedRole !== 'owner') return;
    let active = true;
    setLoadingShops(true);
    Promise.all([
      fetchAvailableRegistrationShops(),
      fetchRegisteredShopLocations(),
    ])
      .then(([shops, regPins]) => {
        if (!active) return;
        setAvailableShops(shops);
        setRegisteredShopPins(regPins);
        setSelectedShopId((prev) =>
          prev && shops.some((s) => s.shopId === prev)
            ? prev
            : (shops[0]?.shopId ?? '')
        );
      })
      .catch(() => {
        if (!active) return;
        setAvailableShops([]);
      })
      .finally(() => {
        if (active) setLoadingShops(false);
      });
    return () => {
      active = false;
    };
  }, [mode, selectedRole]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    setMismatchTargetRole(null);
    setProviderDisabled(false);
    if (nextMode !== 'forgot') {
      setResetSentTo(null);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setMismatchTargetRole(null);
    setProviderDisabled(false);

    const cleanEmail = email.trim().toLowerCase();
    if (!validateEmail(cleanEmail)) {
      setErrorMsg(
        lang === 'kn'
          ? 'ದಯವಿಟ್ಟು ಮಾನ್ಯವಾದ ಇಮೇಲ್ ವಿಳಾಸವನ್ನು ನಮೂದಿಸಿ.'
          : 'Please enter a valid email address.'
      );
      return;
    }
    if (!password) {
      setErrorMsg(
        lang === 'kn'
          ? 'ದಯವಿಟ್ಟು ನಿಮ್ಮ ಪಾಸ್‌ವರ್ಡ್ ನಮೂದಿಸಿ.'
          : 'Please enter your password.'
      );
      return;
    }

    setBusy(true);
    try {
      const signedUser = await loginWithEmailPassword(cleanEmail, password);
      let account = await getUserAccountDoc(signedUser.uid);

      // Preserve pre-existing accounts seamlessly if /users/{uid} was not created yet
      if (!account) {
        const ownedShop = await getOwnerShopByUidOnce(signedUser.uid);
        const inferredRole: UserRole = ownedShop ? 'owner' : selectedRole;
        account = await createUserAccountDoc({
          uid: signedUser.uid,
          email: signedUser.email || cleanEmail,
          name: signedUser.displayName || cleanEmail.split('@')[0] || 'User',
          role: inferredRole,
          shopId: ownedShop ?? undefined,
        });
      }

      // Enforce separate Customer vs Shop Owner portals cleanly
      if (account.role !== selectedRole) {
        await signOutUser();
        setMismatchTargetRole(account.role);
        setErrorMsg(
          account.role === 'owner'
            ? lang === 'kn'
              ? 'ಈ ಇಮೇಲ್ ಅಂಗಡಿ ಮಾಲೀಕರ ಖಾತೆಯಾಗಿ ನೋಂದಾಯಿಸಲ್ಪಟ್ಟಿದೆ. ದಯವಿಟ್ಟು ಅಂಗಡಿ ಮಾಲೀಕ ಲಾಗಿನ್ ಆಯ್ಕೆಮಾಡಿ.'
              : 'This email is registered as a Shop Owner account. Please sign in using the Shop Owner tab.'
            : lang === 'kn'
              ? 'ಈ ಇಮೇಲ್ ಗ್ರಾಹಕ ಖಾತೆಯಾಗಿ ನೋಂದಾಯಿಸಲ್ಪಟ್ಟಿದೆ. ದಯವಿಟ್ಟು ಗ್ರಾಹಕ ಲಾಗಿನ್ ಆಯ್ಕೆಮಾಡಿ.'
              : 'This email is registered as a Customer account. Please sign in using the Customer tab.'
        );
        return;
      }

      // Migrate legacy owner account without shopId by binding strictly to their existing owned shop
      if (account.role === 'owner' && !account.shopId) {
        const ownedShop = await getOwnerShopByUidOnce(signedUser.uid);
        if (ownedShop) {
          await bindOwnerShopIdOnce(signedUser.uid, ownedShop);
          account = { ...account, shopId: ownedShop };
        }
      }

      let customerProfile: CustomerProfile | undefined;
      if (account.role === 'customer') {
        const existingCust = await getCustomerProfileDoc();
        customerProfile = existingCust ?? {
          customerId: signedUser.uid,
          email: account.email,
          name: account.name,
          mobile: account.phone ?? '',
          address: account.address ?? '',
        };
      }

      onAuthenticated({
        user: signedUser,
        account,
        customerProfile,
      });
    } catch (err) {
      const parsed = formatAuthError(err);
      setErrorMsg(parsed.message);
      setProviderDisabled(parsed.isProviderDisabled);
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setMismatchTargetRole(null);
    setProviderDisabled(false);

    const cleanName = fullName.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (cleanName.length < 2) {
      setErrorMsg(
        lang === 'kn'
          ? 'ದಯವಿಟ್ಟು ನಿಮ್ಮ ಪೂರ್ಣ ಹೆಸರನ್ನು ನಮೂದಿಸಿ (ಕನಿಷ್ಠ 2 ಅಕ್ಷರಗಳು).'
          : 'Please enter your full name (at least 2 characters).'
      );
      return;
    }
    if (!validateEmail(cleanEmail)) {
      setErrorMsg(
        lang === 'kn'
          ? 'ದಯವಿಟ್ಟು ಮಾನ್ಯವಾದ ಇಮೇಲ್ ವಿಳಾಸವನ್ನು ನಮೂದಿಸಿ.'
          : 'Please enter a valid email address.'
      );
      return;
    }
    if (
      password.length < 8 ||
      !/[a-zA-Z]/.test(password) ||
      !/\d/.test(password)
    ) {
      setErrorMsg(
        lang === 'kn'
          ? 'ಪಾಸ್‌ವರ್ಡ್ ಕನಿಷ್ಠ 8 ಅಕ್ಷರಗಳಿರಬೇಕು ಮತ್ತು ಅಕ್ಷರಗಳು ಹಾಗೂ ಸಂಖ್ಯೆಗಳನ್ನು ಹೊಂದಿರಬೇಕು.'
          : 'Password must be at least 8 characters and include both letters and numbers.'
      );
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(
        lang === 'kn'
          ? 'ಪಾಸ್‌ವರ್ಡ್‌ಗಳು ಹೊಂದಿಕೆಯಾಗುತ್ತಿಲ್ಲ.'
          : 'Passwords do not match. Please re-enter to confirm.'
      );
      return;
    }

    const isClaimPartnerFlow =
      selectedRole === 'owner' &&
      ownerRegType === 'existing' &&
      existingShopMode === 'claim';

    if (selectedRole === 'owner') {
      if (isClaimPartnerFlow) {
        if (!selectedShopId) {
          setErrorMsg(
            lang === 'kn'
              ? 'ದಯವಿಟ್ಟು ನೋಂದಾಯಿಸಲು ನಿಮ್ಮ ಅಂಗಡಿಯನ್ನು ಆಯ್ಕೆಮಾಡಿ.'
              : 'Please select an unclaimed KiranaSetu partner shop slot.'
          );
          return;
        }
      } else {
        if (shopName.trim().length < 2) {
          setErrorMsg(
            lang === 'kn'
              ? 'ದಯವಿಟ್ಟು ನಿಮ್ಮ ಅಂಗಡಿಯ ಹೆಸರನ್ನು ನಮೂದಿಸಿ (ಕನಿಷ್ಠ 2 ಅಕ್ಷರಗಳು).'
              : 'Please enter your shop name (at least 2 characters).'
          );
          return;
        }
        const digitsOnly = shopPhone.replace(/\D/g, '');
        if (digitsOnly.length < 10) {
          setErrorMsg(
            lang === 'kn'
              ? 'ದಯವಿಟ್ಟು ಮಾನ್ಯವಾದ 10 ಅಂಕಿಯ ಸಂಪರ್ಕ ಸಂಖ್ಯೆಯನ್ನು ನಮೂದಿಸಿ.'
              : 'Please enter a valid 10-digit shop contact number.'
          );
          return;
        }
        if (shopArea.trim().length < 2 || shopAddress.trim().length < 5) {
          setErrorMsg(
            lang === 'kn'
              ? 'ದಯವಿಟ್ಟು ಅಂಗಡಿಯ ಪ್ರದೇಶ ಮತ್ತು ಪೂರ್ಣ ವಿಳಾಸವನ್ನು ನಮೂದಿಸಿ.'
              : 'Please enter your shop neighborhood area and full address.'
          );
          return;
        }
        if (!shopOpeningTime || !shopClosingTime || shopOpeningTime === shopClosingTime) {
          setErrorMsg(
            lang === 'kn'
              ? 'ದಯವಿಟ್ಟು ಅಂಗಡಿ ತೆರೆಯುವ ಮತ್ತು ಮುಚ್ಚುವ ಸಮಯವನ್ನು ಸರಿಯಾಗಿ ಆಯ್ಕೆಮಾಡಿ.'
              : 'Please enter valid opening and closing timings (cannot be identical).'
          );
          return;
        }
        if (!Number.isFinite(shopLocation.lat) || !Number.isFinite(shopLocation.lng)) {
          setErrorMsg(
            lang === 'kn'
              ? 'ದಯವಿಟ್ಟು ನಕ್ಷೆಯಲ್ಲಿ ನಿಮ್ಮ ಅಂಗಡಿಯ ನಿಖರ ಸ್ಥಳವನ್ನು ಆಯ್ಕೆಮಾಡಿ.'
              : 'Please pin your shop location on the map.'
          );
          return;
        }
        if (fetchedGoogleShop && !ownerConfirmedFetchedShop) {
          setErrorMsg(
            lang === 'kn'
              ? 'ನೋಂದಾಯಿಸುವ ಮೊದಲು ಗೂಗಲ್ ನಕ್ಷೆಯಿಂದ ಪಡೆದ ಅಂಗಡಿ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ದೃಢೀಕರಣ ಬಾಕ್ಸ್ ಅನ್ನು ಟಿಕ್ ಮಾಡಿ.'
              : 'Please review the Google Maps store details and tick the owner confirmation checkbox before submitting registration.'
          );
          return;
        }
      }
    } else {
      // Customer registration: MANDATORY delivery address + valid Google Maps coordinates
      const cleanCustomerAddr = address.trim();
      if (cleanCustomerAddr.length < 8) {
        setErrorMsg(
          lang === 'kn'
            ? 'ಗ್ರಾಹಕ ನೋಂದಣಿಗೆ ಸಂಪೂರ್ಣ ವಿತರಣಾ ವಿಳಾಸ ಕಡ್ಡಾಯವಾಗಿದೆ (ಕನಿಷ್ಠ 8 ಅಕ್ಷರಗಳು).'
            : 'A complete delivery address (at least 8 characters) is mandatory for customer registration.'
        );
        return;
      }
      if (
        !customerLocation.confirmed ||
        !Number.isFinite(customerLocation.lat) ||
        !Number.isFinite(customerLocation.lng) ||
        (Math.abs(customerLocation.lat) < 0.0001 &&
          Math.abs(customerLocation.lng) < 0.0001)
      ) {
        setErrorMsg(
          lang === 'kn'
            ? 'ದಯವಿಟ್ಟು ಗೂಗಲ್ ನಕ್ಷೆಯಲ್ಲಿ ನಿಮ್ಮ ವಿತರಣಾ ಸ್ಥಳವನ್ನು ಹುಡುಕಿ ಅಥವಾ ಪಿನ್ ಮಾಡಿ ದೃಢೀಕರಿಸಿ.'
            : 'Please search or pin and confirm your exact delivery location on Google Maps before registering.'
        );
        return;
      }
    }

    setBusy(true);
    try {
      // Pre-validate on backend BEFORE creating Firebase Auth account to prevent orphan Auth records
      if (selectedRole === 'owner' && !isClaimPartnerFlow) {
        const dupPreCheck = await checkShopRegistrationDuplicate({
          shopName: shopName.trim(),
          areaEn: shopArea.trim(),
          phone: shopPhone.trim(),
          lat: shopLocation.lat,
          lng: shopLocation.lng,
          placeId: shopLocation.placeId,
        });
        if (dupPreCheck.duplicate) {
          setErrorMsg(
            dupPreCheck.reason ||
              `A shop matching "${dupPreCheck.matchedShopName || shopName.trim()}" is already registered on KiranaSetu.`
          );
          setBusy(false);
          return;
        }
      } else if (selectedRole === 'customer') {
        const customerCheck = await validateCustomerRegistrationOnServer({
          fullName: cleanName,
          address: address.trim(),
          lat: customerLocation.lat,
          lng: customerLocation.lng,
        });
        if (!customerCheck.valid) {
          setErrorMsg(
            customerCheck.error ||
              'A valid delivery address and map location are mandatory for customer registration.'
          );
          setBusy(false);
          return;
        }
      }

      const createdUser = await registerWithEmailPassword(
        cleanEmail,
        password,
        cleanName
      );

      let account: UserAccount;
      if (selectedRole === 'owner') {
        try {
          if (isClaimPartnerFlow) {
            account = await registerShopOwnerWithShop({
              uid: createdUser.uid,
              email: cleanEmail,
              name: cleanName,
              shopId: selectedShopId as StoreId,
            });
          } else {
            account = await registerShopOwnerWithShop({
              uid: createdUser.uid,
              email: cleanEmail,
              name: cleanName,
              newShop: {
                registrationType: ownerRegType,
                shopName: shopName.trim(),
                phone: shopPhone.trim(),
                areaEn: shopArea.trim(),
                addressEn: shopAddress.trim(),
                lat: shopLocation.lat,
                lng: shopLocation.lng,
                placeId: shopLocation.placeId,
                openingTime: shopOpeningTime,
                closingTime: shopClosingTime,
                deliveryRadiusKm: shopDeliveryRadiusKm,
                specialtyEn: shopSpecialty.trim() || undefined,
              },
            });
          }
        } catch (bindErr) {
          // Roll back newly created Firebase Auth user if atomic shop claim failed
          await createdUser.delete().catch(() => signOutUser().catch(() => undefined));
          throw bindErr;
        }
      } else {
        try {
          account = await createUserAccountDoc({
            uid: createdUser.uid,
            email: cleanEmail,
            name: cleanName,
            role: 'customer',
            address: address.trim(),
            lat: customerLocation.lat,
            lng: customerLocation.lng,
            addressFields: {
              houseNumber: customerLocation.houseNumber,
              streetName: customerLocation.streetName,
              area: customerLocation.area,
              landmark: customerLocation.landmark,
              city: customerLocation.city,
              pincode: customerLocation.pincode,
            },
          });
        } catch (custErr) {
          await createdUser.delete().catch(() => signOutUser().catch(() => undefined));
          throw custErr;
        }
      }

      const customerProfile: CustomerProfile | undefined =
        selectedRole === 'customer'
          ? {
              customerId: createdUser.uid,
              email: cleanEmail,
              name: cleanName,
              mobile: '',
              address: address.trim(),
              lat: Number(customerLocation.lat.toFixed(6)),
              lng: Number(customerLocation.lng.toFixed(6)),
            }
          : undefined;

      onAuthenticated({
        user: createdUser,
        account,
        customerProfile,
      });
    } catch (err) {
      const parsed = formatAuthError(err);
      setErrorMsg(parsed.message);
      setProviderDisabled(parsed.isProviderDisabled);
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setProviderDisabled(false);

    const cleanEmail = email.trim().toLowerCase();
    if (!validateEmail(cleanEmail)) {
      setErrorMsg(
        lang === 'kn'
          ? 'ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸಲು ಮಾನ್ಯವಾದ ಇಮೇಲ್ ವಿಳಾಸವನ್ನು ನಮೂದಿಸಿ.'
          : 'Please enter a valid email address to reset your password.'
      );
      return;
    }

    setBusy(true);
    try {
      await requestPasswordResetEmail(cleanEmail);
      setResetSentTo(cleanEmail);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      // Avoid user-enumeration on user-not-found by showing neutral confirmation
      if (code === 'auth/user-not-found') {
        setResetSentTo(cleanEmail);
      } else {
        const parsed = formatAuthError(err);
        setErrorMsg(parsed.message);
        setProviderDisabled(parsed.isProviderDisabled);
      }
    } finally {
      setBusy(false);
    }
  };

  const isOwnerSelected = selectedRole === 'owner';

  return (
    <div className="min-h-screen bg-[#FCFBF7] text-[#1F241F] flex flex-col">
      {/* Top Header matching KiranaSetu Courtyard Design */}
      <header className="w-full bg-[#FCFBF7]/95 border-b border-[#ECE7DC]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-[68px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#EAF5EE] border border-[#236B48]/20 flex items-center justify-center shadow-xs">
              <Store className="w-5 h-5 text-[#236B48]" />
            </div>
            <div className="flex flex-col leading-tight">
              <div className="flex items-baseline gap-2">
                <span className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-[#1F241F]">
                  KiranaSetu
                </span>
                <span className="font-kannada text-sm font-medium text-[#236B48]">
                  ಕಿರಾಣಾಸೇತು
                </span>
              </div>
              <span className="text-[11px] text-[#5F645E]">
                {lang === 'en'
                  ? 'Neighborhood Kirana Courtyard • Shivamogga'
                  : 'ನೆರೆಹೊರೆಯ ಕಿರಾಣಿ ಅಂಗಡಿಗಳ ಅಂಗಳ • ಶಿವಮೊಗ್ಗ'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#ECE7DC] text-xs font-semibold text-[#1F241F] hover:bg-[#F8F5EE] transition-colors cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5 text-[#236B48]" />
            <span>{lang === 'en' ? 'ಕನ್ನಡ' : 'English'}</span>
          </button>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Courtyard Welcome & Separate Role Overview */}
          <div className="lg:col-span-5 space-y-6 lg:pt-2">
            <div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EAF5EE] border border-[#236B48]/20 text-xs font-semibold text-[#236B48] mb-3">
                <ShieldCheck className="w-3.5 h-3.5" />
                {lang === 'en'
                  ? 'Email & Password Sign-In'
                  : 'ಇಮೇಲ್ ಮತ್ತು ಪಾಸ್‌ವರ್ಡ್ ಲಾಗಿನ್'}
              </span>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#1F241F] tracking-tight leading-tight">
                {lang === 'en'
                  ? 'Your trusted neighborhood kirana, online.'
                  : 'ನಿಮ್ಮ ನಂಬಿಕಸ್ಥ ನೆರೆಹೊರೆಯ ಕಿರಾಣಿ ಅಂಗಡಿ ಈಗ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ.'}
              </h1>
              <p className="mt-3 text-sm text-[#5F645E] leading-relaxed">
                {lang === 'en'
                  ? 'Sign in or create an account with your email and password. Customer and Shop Owner accounts remain strictly separated and route directly to their respective dashboards.'
                  : 'ನಿಮ್ಮ ಇಮೇಲ್ ಮತ್ತು ಪಾಸ್‌ವರ್ಡ್ ಬಳಸಿ ಲಾಗಿನ್ ಮಾಡಿ ಅಥವಾ ಹೊಸ ಖಾತೆ ತೆರೆಯಿರಿ. ಗ್ರಾಹಕ ಮತ್ತು ಅಂಗಡಿ ಮಾಲೀಕ ಖಾತೆಗಳು ಸಂಪೂರ್ಣವಾಗಿ ಪ್ರತ್ಯೇಕವಾಗಿರುತ್ತವೆ.'}
              </p>
            </div>

            <div className="space-y-3">
              {/* Customer Role Info Card */}
              <div
                onClick={() => {
                  setSelectedRole('customer');
                  setErrorMsg(null);
                  setMismatchTargetRole(null);
                }}
                className={`rounded-2xl border p-4 transition-colors cursor-pointer ${
                  !isOwnerSelected
                    ? 'border-[#236B48] bg-[#F4FAF6]'
                    : 'border-[#ECE7DC] bg-white hover:bg-[#FAF8F2]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#EAF5EE] border border-[#236B48]/20 flex items-center justify-center shrink-0">
                    <ShoppingBasket className="w-5 h-5 text-[#236B48]" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1F241F]">
                      {lang === 'en' ? 'Customer Account' : 'ಗ್ರಾಹಕ ಖಾತೆ'}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#5F645E] leading-relaxed">
                      {lang === 'en'
                        ? 'Browse nearby kirana stores, scan handwritten chitha lists, order by exact weight, and track packing & delivery live.'
                        : 'ಹತ್ತಿರದ ಕಿರಾಣಿ ಅಂಗಡಿಗಳಲ್ಲಿ ದಿನಸಿ ಖರೀದಿಸಿ, ಚೀಟಿ ಸ್ಕ್ಯಾನ್ ಮಾಡಿ ಮತ್ತು ಲೈವ್ ಆರ್ಡರ್ ಟ್ರ್ಯಾಕ್ ಮಾಡಿ.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Shop Owner Role Info Card */}
              <div
                onClick={() => {
                  setSelectedRole('owner');
                  setErrorMsg(null);
                  setMismatchTargetRole(null);
                }}
                className={`rounded-2xl border p-4 transition-colors cursor-pointer ${
                  isOwnerSelected
                    ? 'border-[#236B48] bg-[#F4FAF6]'
                    : 'border-[#ECE7DC] bg-white hover:bg-[#FAF8F2]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#FEF5E2] border border-[#B27412]/25 flex items-center justify-center shrink-0">
                    <Store className="w-5 h-5 text-[#B27412]" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1F241F]">
                      {lang === 'en' ? 'Shop Owner Account' : 'ಅಂಗಡಿ ಮಾಲೀಕ ಖಾತೆ'}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#5F645E] leading-relaxed">
                      {lang === 'en'
                        ? 'Manage strictly your own shop inventory, stock arrivals, incoming orders, product demand analytics, smart restock alerts, and sales reports.'
                        : 'ನಿಮ್ಮ ಅಂಗಡಿಯ ದಾಸ್ತಾನು, ಆರ್ಡರ್‌ಗಳು, ಬೇಡಿಕೆ ವಿಶ್ಲೇಷಣೆ ಮತ್ತು ಮಾರಾಟ ವರದಿಗಳನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ನಿರ್ವಹಿಸಿ.'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Email & Password Auth Card */}
          <section className="lg:col-span-7 bg-[#FFFFFF] rounded-2xl border border-[#ECE7DC] shadow-sm overflow-hidden">
            {/* Top Mode Tabs (Sign In / Create Account) or Forgot Password Header */}
            {mode !== 'forgot' ? (
              <div className="grid grid-cols-2 border-b border-[#ECE7DC] bg-[#F8F5EE]">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`py-3.5 px-4 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer border-b-2 ${
                    mode === 'login'
                      ? 'bg-white text-[#236B48] border-[#236B48]'
                      : 'text-[#5F645E] border-transparent hover:text-[#1F241F]'
                  }`}
                >
                  <LogIn className="w-4 h-4" />
                  <span>{lang === 'en' ? 'Sign In' : 'ಲಾಗಿನ್'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`py-3.5 px-4 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer border-b-2 ${
                    mode === 'register'
                      ? 'bg-white text-[#236B48] border-[#236B48]'
                      : 'text-[#5F645E] border-transparent hover:text-[#1F241F]'
                  }`}
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{lang === 'en' ? 'Create Account' : 'ಹೊಸ ಖಾತೆ'}</span>
                </button>
              </div>
            ) : (
              <div className="px-6 py-4 border-b border-[#ECE7DC] bg-[#F8F5EE] flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-[#EAF5EE] text-[#236B48] flex items-center justify-center">
                    <KeyRound className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1F241F]">
                      {lang === 'en' ? 'Reset Your Password' : 'ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸಿ'}
                    </h2>
                    <p className="text-[11px] text-[#5F645E]">
                      {lang === 'en'
                        ? 'We will email you a secure password reset link'
                        : 'ಸುರಕ್ಷಿತ ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸುವ ಲಿಂಕ್ ಅನ್ನು ಇಮೇಲ್ ಮಾಡುತ್ತೇವೆ'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#236B48] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{lang === 'en' ? 'Back to Sign In' : 'ಲಾಗಿನ್‌ಗೆ ಹಿಂತಿರುಗಿ'}</span>
                </button>
              </div>
            )}

            <div className="p-6 sm:p-7">
              {/* Role Selector (Shown on both Sign In & Create Account) */}
              {mode !== 'forgot' && (
                <div className="mb-5">
                  <label className="block text-xs font-semibold text-[#5F645E] uppercase tracking-wider mb-2">
                    {mode === 'login'
                      ? lang === 'en'
                        ? 'Sign in as'
                        : 'ಯಾರಾಗಿ ಲಾಗಿನ್ ಆಗಬೇಕು'
                      : lang === 'en'
                        ? 'Choose account role'
                        : 'ಖಾತೆಯ ಪಾತ್ರವನ್ನು ಆಯ್ಕೆಮಾಡಿ'}
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRole('customer');
                        setErrorMsg(null);
                        setMismatchTargetRole(null);
                      }}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 px-3 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                        selectedRole === 'customer'
                          ? 'border-[#236B48] bg-[#EAF5EE] text-[#1E5C3E]'
                          : 'border-[#ECE7DC] bg-[#FCFBF7] text-[#5F645E] hover:bg-[#F8F5EE]'
                      }`}
                    >
                      <ShoppingBasket className="w-4 h-4 shrink-0" />
                      <span>{lang === 'en' ? 'Customer' : 'ಗ್ರಾಹಕ'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRole('owner');
                        setErrorMsg(null);
                        setMismatchTargetRole(null);
                      }}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 px-3 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                        selectedRole === 'owner'
                          ? 'border-[#236B48] bg-[#EAF5EE] text-[#1E5C3E]'
                          : 'border-[#ECE7DC] bg-[#FCFBF7] text-[#5F645E] hover:bg-[#F8F5EE]'
                      }`}
                    >
                      <Store className="w-4 h-4 shrink-0" />
                      <span>{lang === 'en' ? 'Shop Owner' : 'ಅಂಗಡಿ ಮಾಲೀಕ'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* ── SIGN IN FORM ── */}
              {mode === 'login' && (
                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                    >
                      {lang === 'en' ? 'Email Address' : 'ಇಮೇಲ್ ವಿಳಾಸ'}
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#5F645E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          isOwnerSelected
                            ? 'owner@malgudiangadi.in'
                            : 'ananya@example.com'
                        }
                        required
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#FCFBF7] border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-semibold text-[#1F241F]"
                      >
                        {lang === 'en' ? 'Password' : 'ಪಾಸ್‌ವರ್ಡ್'}
                      </label>
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-semibold text-[#236B48] hover:underline cursor-pointer"
                      >
                        {lang === 'en' ? 'Forgot password?' : 'ಪಾಸ್‌ವರ್ಡ್ ಮರೆತಿರಾ?'}
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#5F645E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        required
                        className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#FCFBF7] border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={
                          showPassword ? 'Hide password' : 'Show password'
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5F645E] hover:text-[#1F241F] cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{errorMsg}</span>
                      </div>
                      {mismatchTargetRole && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRole(mismatchTargetRole);
                            setErrorMsg(null);
                            setMismatchTargetRole(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-white border border-rose-200 px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
                        >
                          <span>
                            {mismatchTargetRole === 'owner'
                              ? 'Switch to Shop Owner Sign In'
                              : 'Switch to Customer Sign In'}
                          </span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}

                  {providerDisabled && (
                    <div className="rounded-xl border border-[#EED9B7] bg-[#FEF9EE] p-3.5 text-xs text-[#7A4D08] space-y-2">
                      <p className="font-semibold">
                        One-time Firebase Console setup required:
                      </p>
                      <ol className="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed">
                        <li>
                          Open Firebase Console → Authentication → Sign-in method.
                        </li>
                        <li>
                          Select <strong>Email/Password</strong>, toggle{' '}
                          <strong>Enable</strong>, and click <strong>Save</strong>.
                        </li>
                        <li>Return here and sign in or create your account.</li>
                      </ol>
                      <a
                        href={FIREBASE_AUTH_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#236B48] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1B5539]"
                      >
                        <span>Open Firebase Sign-In Providers</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3 px-4 rounded-xl bg-[#236B48] hover:bg-[#1B5539] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>
                      {busy
                        ? lang === 'en'
                          ? 'Signing in...'
                          : 'ಲಾಗಿನ್ ಆಗುತ್ತಿದೆ...'
                        : isOwnerSelected
                          ? lang === 'en'
                            ? 'Sign In to Shop Owner Dashboard'
                            : 'ಅಂಗಡಿ ಮಾಲೀಕರ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ಗೆ ಲಾಗಿನ್ ಮಾಡಿ'
                          : lang === 'en'
                            ? 'Sign In to Customer Storefront'
                            : 'ಗ್ರಾಹಕ ಅಂಗಳಕ್ಕೆ ಲಾಗಿನ್ ಮಾಡಿ'}
                    </span>
                  </button>

                  <p className="text-center text-xs text-[#5F645E] pt-1">
                    {lang === 'en' ? "Don't have an account? " : 'ಇನ್ನೂ ಖಾತೆ ಇಲ್ಲವೇ? '}
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className="font-semibold text-[#236B48] hover:underline cursor-pointer"
                    >
                      {lang === 'en' ? 'Register here' : 'ಇಲ್ಲಿ ನೋಂದಾಯಿಸಿ'}
                    </button>
                  </p>
                </form>
              )}

              {/* ── REGISTRATION FORM ── */}
              {mode === 'register' && (
                <form onSubmit={handleRegisterSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="reg-name"
                      className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                    >
                      {isOwnerSelected
                        ? lang === 'en'
                          ? 'Shop Owner Full Name *'
                          : 'ಅಂಗಡಿ ಮಾಲೀಕರ ಪೂರ್ಣ ಹೆಸರು *'
                        : lang === 'en'
                          ? 'Full Name *'
                          : 'ಪೂರ್ಣ ಹೆಸರು *'}
                    </label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-[#5F645E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="reg-name"
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder={
                          isOwnerSelected
                            ? 'e.g. Ramesh Kulkarni'
                            : 'e.g. Ananya Rao'
                        }
                        required
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#FCFBF7] border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                    >
                      {lang === 'en' ? 'Email Address *' : 'ಇಮೇಲ್ ವಿಳಾಸ *'}
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#5F645E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="reg-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          isOwnerSelected
                            ? 'owner@malgudiangadi.in'
                            : 'ananya@example.com'
                        }
                        required
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#FCFBF7] border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-password"
                        className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                      >
                        {lang === 'en' ? 'Password *' : 'ಪಾಸ್‌ವರ್ಡ್ *'}
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#5F645E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="reg-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Min. 8 chars"
                          required
                          className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#FCFBF7] border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={
                            showPassword ? 'Hide password' : 'Show password'
                          }
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5F645E] hover:text-[#1F241F] cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-confirm-password"
                        className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                      >
                        {lang === 'en'
                          ? 'Confirm Password *'
                          : 'ಪಾಸ್‌ವರ್ಡ್ ದೃಢೀಕರಿಸಿ *'}
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#5F645E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="reg-confirm-password"
                          type={showConfirmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          required
                          className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#FCFBF7] border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((prev) => !prev)}
                          aria-label={
                            showConfirmPassword
                              ? 'Hide confirm password'
                              : 'Show confirm password'
                          }
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5F645E] hover:text-[#1F241F] cursor-pointer"
                        >
                          {showConfirmPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Password Strength Meter */}
                  {password.length > 0 && (
                    <div className="space-y-1">
                      <div className="flex gap-1.5">
                        {[1, 2, 3].map((lvl) => (
                          <div
                            key={lvl}
                            className={`h-1.5 flex-1 rounded-full transition-colors ${
                              strength.score >= lvl
                                ? strength.barColor
                                : 'bg-[#ECE7DC]'
                            }`}
                          />
                        ))}
                      </div>
                      <p className="text-[11px] text-[#5F645E]">
                        Strength: <strong>{strength.label}</strong> · Use at
                        least 8 characters with letters and numbers.
                      </p>
                    </div>
                  )}

                  {selectedRole === 'owner' && (
                    <div className="space-y-4 rounded-2xl border border-[#DCEAE1] bg-[#F7FBF8] p-4">
                      <div>
                        <p className="text-xs font-bold text-[#1B4F36] uppercase tracking-wider mb-2">
                          {lang === 'en'
                            ? 'Shop Registration Type'
                            : 'ಅಂಗಡಿ ನೋಂದಣಿ ಪ್ರಕಾರ'}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setOwnerRegType('new');
                              setErrorMsg(null);
                            }}
                            className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all cursor-pointer ${
                              ownerRegType === 'new'
                                ? 'border-[#236B48] bg-white shadow-xs'
                                : 'border-[#ECE7DC] bg-[#FCFBF7] hover:bg-white'
                            }`}
                          >
                            <PlusCircle
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                ownerRegType === 'new'
                                  ? 'text-[#236B48]'
                                  : 'text-[#5F645E]'
                              }`}
                            />
                            <div>
                              <span className="block text-xs font-semibold text-[#1F241F]">
                                {lang === 'en'
                                  ? 'Register a New Shop'
                                  : 'ಹೊಸ ಅಂಗಡಿ ನೋಂದಾಯಿಸಿ'}
                              </span>
                              <span className="block text-[11px] text-[#5F645E] mt-0.5">
                                {lang === 'en'
                                  ? 'Launch a brand-new kirana storefront on KiranaSetu'
                                  : 'ಹೊಸ ಕಿರಾಣಿ ಅಂಗಡಿಯನ್ನು ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಆರಂಭಿಸಿ'}
                              </span>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setOwnerRegType('existing');
                              setErrorMsg(null);
                            }}
                            className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all cursor-pointer ${
                              ownerRegType === 'existing'
                                ? 'border-[#236B48] bg-white shadow-xs'
                                : 'border-[#ECE7DC] bg-[#FCFBF7] hover:bg-white'
                            }`}
                          >
                            <Building2
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                ownerRegType === 'existing'
                                  ? 'text-[#236B48]'
                                  : 'text-[#5F645E]'
                              }`}
                            />
                            <div>
                              <span className="block text-xs font-semibold text-[#1F241F]">
                                {lang === 'en'
                                  ? 'Existing Physical Shop'
                                  : 'ಈಗಿರುವ ಭೌತಿಕ ಅಂಗಡಿ'}
                              </span>
                              <span className="block text-[11px] text-[#5F645E] mt-0.5">
                                {lang === 'en'
                                  ? 'Bring your active store online or claim a partner slot'
                                  : 'ನಿಮ್ಮ ಈಗಿರುವ ಅಂಗಡಿಯನ್ನು ಸೇರಿಸಿ'}
                              </span>
                            </div>
                          </button>
                        </div>
                      </div>

                      {ownerRegType === 'existing' && availableShops.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-white border border-[#DCEAE1] p-1.5">
                          <button
                            type="button"
                            onClick={() => setExistingShopMode('onboard')}
                            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                              existingShopMode === 'onboard'
                                ? 'bg-[#236B48] text-white'
                                : 'text-[#4A554E] hover:bg-[#F4FAF6]'
                            }`}
                          >
                            {lang === 'en'
                              ? 'Pin & Onboard My Store'
                              : 'ನನ್ನ ಅಂಗಡಿಯನ್ನು ಪಿನ್ ಮಾಡಿ'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setExistingShopMode('claim')}
                            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                              existingShopMode === 'claim'
                                ? 'bg-[#236B48] text-white'
                                : 'text-[#4A554E] hover:bg-[#F4FAF6]'
                            }`}
                          >
                            {lang === 'en'
                              ? `Claim Listed Partner (${availableShops.length})`
                              : `ಪಟ್ಟಿ ಮಾಡಿದ ಅಂಗಡಿ ಪಡೆಯಿರಿ (${availableShops.length})`}
                          </button>
                        </div>
                      )}

                      {ownerRegType === 'existing' && existingShopMode === 'claim' ? (
                        <div>
                          <label
                            htmlFor="reg-shop"
                            className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                          >
                            {lang === 'en'
                              ? 'Select Unclaimed KiranaSetu Partner Shop *'
                              : 'ಪಟ್ಟಿ ಮಾಡಿದ ಅಂಗಡಿಯನ್ನು ಆಯ್ಕೆಮಾಡಿ *'}
                          </label>
                          {loadingShops ? (
                            <div className="flex items-center gap-2 rounded-xl border border-[#ECE7DC] bg-white px-3.5 py-2.5 text-xs text-[#5F645E]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#236B48]" />
                              <span>Checking available partner shop slots...</span>
                            </div>
                          ) : availableShops.length === 0 ? (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                              All pre-listed partner slots are claimed. Switch to &ldquo;Pin &amp; Onboard My Store&rdquo; above to add your physical shop with Google Maps.
                            </div>
                          ) : (
                            <div className="relative">
                              <Store className="w-4 h-4 text-[#236B48] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <select
                                id="reg-shop"
                                value={selectedShopId}
                                onChange={(e) => setSelectedShopId(e.target.value as StoreId)}
                                required
                                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-[#ECE7DC] text-sm text-[#1F241F] focus:outline-none focus:border-[#236B48]"
                              >
                                {availableShops.map((shop) => (
                                  <option key={shop.shopId} value={shop.shopId}>
                                    {shop.nameEn} ({shop.areaEn})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-3.5">
                          <div ref={shopMapContainerRef}>
                            <p className="text-xs font-semibold text-[#1F241F] mb-1.5">
                              {lang === 'en'
                                ? '1. Select Your Store or Pin Exact Location on Google Maps *'
                                : '1. ಗೂಗಲ್ ನಕ್ಷೆಯಲ್ಲಿ ನಿಮ್ಮ ಅಂಗಡಿಯನ್ನು ಆಯ್ಕೆಮಾಡಿ ಅಥವಾ ಪಿನ್ ಮಾಡಿ *'}
                            </p>
                            <ShopLocationMapPicker
                              lang={lang}
                              mode="shop"
                              autoDetectOnMount
                              existingShops={registeredShopPins}
                              value={shopLocation}
                              onSelectGoogleShopDetails={
                                handleGoogleShopDetailsFetched
                              }
                              onClearGoogleShopDetails={
                                handleClearFetchedGoogleShop
                              }
                              onChange={(nextLoc) => {
                                setShopLocation(nextLoc);
                                if (
                                  nextLoc.selectedPlaceName &&
                                  !shopName.trim()
                                ) {
                                  setShopName(
                                    nextLoc.selectedPlaceName
                                      .trim()
                                      .slice(0, 80)
                                  );
                                }
                                if (nextLoc.area.trim()) {
                                  setShopArea(nextLoc.area.trim());
                                }
                                if (nextLoc.formattedAddress.trim()) {
                                  setShopAddress(
                                    nextLoc.formattedAddress.trim()
                                  );
                                }
                              }}
                            />
                            {nearbyDuplicateShopWarning && (
                              <div className="mt-2 flex items-start gap-2 rounded-xl border border-[#F2D4C8] bg-[#FDF0EB] px-3 py-2 text-[11px] text-[#9E3C1D]">
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>
                                  {lang === 'kn'
                                    ? `ಎಚ್ಚರಿಕೆ: "${nearbyDuplicateShopWarning.shopName}" ಈಗಾಗಲೇ KiranaSetu ನಲ್ಲಿ ನೋಂದಾಯಿಸಲಾಗಿದೆ (${nearbyDuplicateShopWarning.distM} ಮೀ ದೂರ).`
                                    : nearbyDuplicateShopWarning.reason === 'name'
                                      ? `Duplicate KiranaSetu shop detected: "${nearbyDuplicateShopWarning.shopName}" is already registered ${nearbyDuplicateShopWarning.distM}m away. Select a different location or verify your storefront.`
                                      : `Duplicate KiranaSetu shop location: "${nearbyDuplicateShopWarning.shopName}" is already registered ${nearbyDuplicateShopWarning.distM}m from this pin. Select a different map location if this is not your store.`}
                                </span>
                              </div>
                            )}
                          </div>

                          {fetchedGoogleShop && (
                            <div
                              className={`rounded-2xl border p-3.5 space-y-3 transition-colors ${
                                ownerConfirmedFetchedShop
                                  ? 'border-[#236B48] bg-[#EAF5EE]/80'
                                  : 'border-[#E6C587] bg-[#FEF9EE]'
                              }`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <CheckCircle2
                                      className={`w-4 h-4 shrink-0 ${
                                        ownerConfirmedFetchedShop
                                          ? 'text-[#236B48]'
                                          : 'text-[#B86A14]'
                                      }`}
                                    />
                                    <h4 className="text-xs font-bold text-[#1F241F]">
                                      {lang === 'en'
                                        ? 'Google Maps Store Details — Review & Confirm'
                                        : 'ಗೂಗಲ್ ನಕ್ಷೆ ಅಂಗಡಿ ವಿವರಗಳು — ಪರಿಶೀಲಿಸಿ ಮತ್ತು ದೃಢೀಕರಿಸಿ'}
                                    </h4>
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-[#4E5C54]">
                                    {lang === 'en'
                                      ? 'Autofilled from Google Maps Places. Review below, edit any field if needed, and confirm before registering.'
                                      : 'ಗೂಗಲ್ ನಕ್ಷೆಯಿಂದ ವಿವರಗಳನ್ನು ಸ್ವಯಂಚಾಲಿತವಾಗಿ ತುಂಬಲಾಗಿದೆ. ಪರಿಶೀಲಿಸಿ, ಅಗತ್ಯವಿದ್ದರೆ ತಿದ್ದುಪಡಿ ಮಾಡಿ ಮತ್ತು ದೃಢೀಕರಿಸಿ.'}
                                  </p>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={handleJumpToEditShopDetails}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#D8D3C6] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1F241F] hover:border-[#236B48] hover:text-[#236B48] cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>
                                      {lang === 'en' ? 'Edit Details' : 'ತಿದ್ದುಪಡಿ'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleSelectDifferentMapLocation}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#E2CFC4] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#9E3C1D] hover:bg-[#FDF0EB] cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>
                                      {lang === 'en'
                                        ? 'Select Different Location'
                                        : 'ಬೇರೆ ಸ್ಥಳ ಆಯ್ಕೆಮಾಡಿ'}
                                    </span>
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-xl border border-[#ECE7DC] bg-white p-2.5 text-[11px]">
                                <div>
                                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#5F645E]">
                                    {lang === 'en' ? 'Shop Name' : 'ಅಂಗಡಿ ಹೆಸರು'}
                                  </span>
                                  <span className="font-semibold text-[#1F241F]">
                                    {fetchedGoogleShop.name ||
                                      (lang === 'en'
                                        ? 'Unavailable — enter below'
                                        : 'ಲಭ್ಯವಿಲ್ಲ — ಕೆಳಗೆ ನಮೂದಿಸಿ')}
                                  </span>
                                </div>

                                <div>
                                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#5F645E]">
                                    {lang === 'en'
                                      ? 'Contact Number'
                                      : 'ಸಂಪರ್ಕ ಸಂಖ್ಯೆ'}
                                  </span>
                                  {fetchedGoogleShop.phone ? (
                                    <span className="font-semibold text-[#1F241F]">
                                      {fetchedGoogleShop.phone}
                                    </span>
                                  ) : (
                                    <span className="font-semibold text-[#B86A14]">
                                      {lang === 'en'
                                        ? 'Not listed on Google Maps — enter manually below'
                                        : 'ಗೂಗಲ್ ನಕ್ಷೆಯಲ್ಲಿ ಲಭ್ಯವಿಲ್ಲ — ಕೆಳಗೆ ನಮೂದಿಸಿ'}
                                    </span>
                                  )}
                                </div>

                                <div className="sm:col-span-2">
                                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#5F645E]">
                                    {lang === 'en'
                                      ? 'Complete Address'
                                      : 'ಸಂಪೂರ್ಣ ವಿಳಾಸ'}
                                  </span>
                                  <span className="text-[#1F241F]">
                                    {fetchedGoogleShop.formattedAddress ||
                                      (lang === 'en'
                                        ? 'Not listed on Google Maps — enter manually below'
                                        : 'ಲಭ್ಯವಿಲ್ಲ — ಕೆಳಗೆ ನಮೂದಿಸಿ')}
                                  </span>
                                </div>

                                <div>
                                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#5F645E]">
                                    {lang === 'en'
                                      ? 'Area / Locality'
                                      : 'ಪ್ರದೇಶ / ಬಡಾವಣೆ'}
                                  </span>
                                  <span className="text-[#1F241F]">
                                    {fetchedGoogleShop.area ||
                                      fetchedGoogleShop.city ||
                                      (lang === 'en'
                                        ? 'Enter manually below'
                                        : 'ಕೆಳಗೆ ನಮೂದಿಸಿ')}
                                  </span>
                                </div>

                                <div>
                                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#5F645E]">
                                    {lang === 'en'
                                      ? 'GPS Coordinates'
                                      : 'ಜಿಪಿಎಸ್ ನಿರ್ದೇಶಾಂಕಗಳು'}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-[10.5px] text-[#1F241F]">
                                      {fetchedGoogleShop.lat.toFixed(5)},{' '}
                                      {fetchedGoogleShop.lng.toFixed(5)}
                                    </span>
                                    {fetchedGoogleShop.googleMapsURI && (
                                      <a
                                        href={fetchedGoogleShop.googleMapsURI}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#236B48] hover:underline"
                                      >
                                        <span>Maps</span>
                                        <ExternalLink className="w-2.5 h-2.5" />
                                      </a>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                {nearbyDuplicateShopWarning ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-[#9E3C1D]">
                                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      {lang === 'en'
                                        ? `Conflicts with registered KiranaSetu shop "${nearbyDuplicateShopWarning.shopName}"`
                                        : `"${nearbyDuplicateShopWarning.shopName}" ಈಗಾಗಲೇ ನೋಂದಾಯಿಸಲಾಗಿದೆ`}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 font-medium text-[#236B48]">
                                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      {lang === 'en'
                                        ? 'No duplicate KiranaSetu registration found at this location'
                                        : 'ಈ ಸ್ಥಳದಲ್ಲಿ ಯಾವುದೇ ನಕಲಿ KiranaSetu ನೋಂದಣಿ ಇಲ್ಲ'}
                                    </span>
                                  </span>
                                )}
                              </div>

                              <label className="flex items-start gap-2.5 rounded-xl border border-[#DCE6DF] bg-white px-3 py-2.5 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={ownerConfirmedFetchedShop}
                                  onChange={(e) => {
                                    setOwnerConfirmedFetchedShop(
                                      e.target.checked
                                    );
                                    if (e.target.checked) setErrorMsg(null);
                                  }}
                                  className="mt-0.5 h-4 w-4 rounded border-[#C5DEC9] text-[#236B48] focus:ring-[#236B48]"
                                />
                                <span className="text-[11.5px] font-medium text-[#1F241F] leading-snug">
                                  {lang === 'en'
                                    ? 'I have reviewed the fetched Google Maps details (and edited or filled any missing fields below) and confirm this is my shop.'
                                    : 'ಗೂಗಲ್ ನಕ್ಷೆಯಿಂದ ಪಡೆದ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿದ್ದೇನೆ (ಮತ್ತು ಕೆಳಗಿನ ಅಗತ್ಯ ವಿವರಗಳನ್ನು ತುಂಬಿದ್ದೇನೆ) ಹಾಗೂ ಇದು ನನ್ನ ಅಂಗಡಿ ಎಂದು ದೃಢೀಕರಿಸುತ್ತೇನೆ.'}
                                </span>
                              </label>
                            </div>
                          )}

                          <div ref={shopDetailsFormRef} className="space-y-3">
                            <p className="text-xs font-semibold text-[#1F241F]">
                              {lang === 'en'
                                ? '2. Confirm or Edit Shop Details *'
                                : '2. ಅಂಗಡಿ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ಅಥವಾ ನಮೂದಿಸಿ *'}
                            </p>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label
                                  htmlFor="reg-shop-name"
                                  className="block text-xs font-semibold text-[#1F241F] mb-1"
                                >
                                  {lang === 'en' ? 'Shop Name *' : 'ಅಂಗಡಿಯ ಹೆಸರು *'}
                                </label>
                                <div className="relative">
                                  <Store className="w-4 h-4 text-[#5F645E] absolute left-3 top-1/2 -translate-y-1/2" />
                                  <input
                                    ref={shopNameInputRef}
                                    id="reg-shop-name"
                                    type="text"
                                    value={shopName}
                                    onChange={(e) => setShopName(e.target.value)}
                                    placeholder="e.g. Sri Annapoorna Kirana"
                                    required
                                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                                  />
                                </div>
                              </div>

                              <div>
                                <label
                                  htmlFor="reg-shop-phone"
                                  className="block text-xs font-semibold text-[#1F241F] mb-1"
                                >
                                  {lang === 'en'
                                    ? 'Shop Contact Number *'
                                    : 'ಸಂಪರ್ಕ ಸಂಖ್ಯೆ *'}
                                </label>
                                <div className="relative">
                                  <Phone className="w-4 h-4 text-[#5F645E] absolute left-3 top-1/2 -translate-y-1/2" />
                                  <input
                                    ref={shopPhoneInputRef}
                                    id="reg-shop-phone"
                                    type="tel"
                                    value={shopPhone}
                                    onChange={(e) => setShopPhone(e.target.value)}
                                    placeholder="+91 98450 12345"
                                    required
                                    className={`w-full pl-9 pr-3 py-2 rounded-xl bg-white border text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48] ${
                                      fetchedGoogleShop &&
                                      !fetchedGoogleShop.phone &&
                                      !shopPhone.trim()
                                        ? 'border-[#E6C587] bg-[#FEF9EE]/50'
                                        : 'border-[#ECE7DC]'
                                    }`}
                                  />
                                </div>
                                {fetchedGoogleShop &&
                                  !fetchedGoogleShop.phone &&
                                  !shopPhone.trim() && (
                                    <p className="mt-1 text-[10.5px] font-medium text-[#B86A14]">
                                      {lang === 'en'
                                        ? 'Phone number was unavailable on Google Maps — please enter manually.'
                                        : 'ಗೂಗಲ್ ನಕ್ಷೆಯಲ್ಲಿ ಫೋನ್ ಸಂಖ್ಯೆ ಲಭ್ಯವಿಲ್ಲ — ದಯವಿಟ್ಟು ಕೈಯಾರೆ ನಮೂದಿಸಿ.'}
                                    </p>
                                  )}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label
                                  htmlFor="reg-shop-area"
                                  className="block text-xs font-semibold text-[#1F241F] mb-1"
                                >
                                  {lang === 'en'
                                    ? 'Area / Locality *'
                                    : 'ಪ್ರದೇಶ / ಬಡಾವಣೆ *'}
                                </label>
                                <input
                                  id="reg-shop-area"
                                  type="text"
                                  value={shopArea}
                                  onChange={(e) => setShopArea(e.target.value)}
                                  placeholder="e.g. Gandhi Bazaar"
                                  required
                                  className="w-full px-3 py-2 rounded-xl bg-white border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                                />
                              </div>

                              <div>
                                <label
                                  htmlFor="reg-shop-specialty"
                                  className="block text-xs font-semibold text-[#1F241F] mb-1"
                                >
                                  {lang === 'en'
                                    ? 'Shop Specialty (Optional)'
                                    : 'ಅಂಗಡಿ ವಿಶೇಷತೆ (ಐಚ್ಛಿಕ)'}
                                </label>
                                <input
                                  id="reg-shop-specialty"
                                  type="text"
                                  value={shopSpecialty}
                                  onChange={(e) =>
                                    setShopSpecialty(e.target.value)
                                  }
                                  placeholder="e.g. Daily Staples, Pulses & Oils"
                                  className="w-full px-3 py-2 rounded-xl bg-white border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                                />
                              </div>
                            </div>

                            <div>
                              <label
                                htmlFor="reg-shop-address"
                                className="block text-xs font-semibold text-[#1F241F] mb-1"
                              >
                                {lang === 'en'
                                  ? 'Full Shop Street Address *'
                                  : 'ಪೂರ್ಣ ಅಂಗಡಿ ವಿಳಾಸ *'}
                              </label>
                              <input
                                id="reg-shop-address"
                                type="text"
                                value={shopAddress}
                                onChange={(e) => setShopAddress(e.target.value)}
                                placeholder="Shop No., Cross/Main Road, Landmark, City"
                                required
                                className="w-full px-3 py-2 rounded-xl bg-white border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                              />
                            </div>

                            <div className="grid grid-cols-3 gap-2.5">
                              <div>
                                <label
                                  htmlFor="reg-shop-open"
                                  className="flex items-center gap-1 text-[11px] font-semibold text-[#1F241F] mb-1"
                                >
                                  <Clock className="w-3 h-3 text-[#236B48]" />
                                  <span>
                                    {lang === 'en'
                                      ? 'Opens *'
                                      : 'ತೆರೆಯುವ ಸಮಯ *'}
                                  </span>
                                </label>
                                <input
                                  id="reg-shop-open"
                                  type="time"
                                  value={shopOpeningTime}
                                  onChange={(e) =>
                                    setShopOpeningTime(e.target.value)
                                  }
                                  required
                                  className="w-full px-2.5 py-2 rounded-xl bg-white border border-[#ECE7DC] text-xs font-medium text-[#1F241F] focus:outline-none focus:border-[#236B48]"
                                />
                              </div>

                              <div>
                                <label
                                  htmlFor="reg-shop-close"
                                  className="flex items-center gap-1 text-[11px] font-semibold text-[#1F241F] mb-1"
                                >
                                  <Clock className="w-3 h-3 text-[#236B48]" />
                                  <span>
                                    {lang === 'en'
                                      ? 'Closes *'
                                      : 'ಮುಚ್ಚುವ ಸಮಯ *'}
                                  </span>
                                </label>
                                <input
                                  id="reg-shop-close"
                                  type="time"
                                  value={shopClosingTime}
                                  onChange={(e) =>
                                    setShopClosingTime(e.target.value)
                                  }
                                  required
                                  className="w-full px-2.5 py-2 rounded-xl bg-white border border-[#ECE7DC] text-xs font-medium text-[#1F241F] focus:outline-none focus:border-[#236B48]"
                                />
                              </div>

                              <div>
                                <label
                                  htmlFor="reg-shop-radius"
                                  className="block text-[11px] font-semibold text-[#1F241F] mb-1"
                                >
                                  {lang === 'en'
                                    ? 'Delivery (km)'
                                    : 'ವಿತರಣೆ (ಕಿ.ಮೀ)'}
                                </label>
                                <input
                                  id="reg-shop-radius"
                                  type="number"
                                  min={0.5}
                                  max={50}
                                  step={0.5}
                                  value={shopDeliveryRadiusKm}
                                  onChange={(e) =>
                                    setShopDeliveryRadiusKm(
                                      Math.max(
                                        0.5,
                                        Math.min(
                                          50,
                                          Number(e.target.value) || 3
                                        )
                                      )
                                    )
                                  }
                                  className="w-full px-2.5 py-2 rounded-xl bg-white border border-[#ECE7DC] text-xs font-medium text-[#1F241F] focus:outline-none focus:border-[#236B48]"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      <p className="text-[11px] text-[#3F5347]">
                        {lang === 'en'
                          ? 'Your account is permanently bound to this shop only. Verified shops appear directly in the customer portal.'
                          : 'ನಿಮ್ಮ ಖಾತೆಯು ಈ ಅಂಗಡಿಗೆ ಮಾತ್ರ ಸೀಮಿತವಾಗಿರುತ್ತದೆ.'}
                      </p>
                    </div>
                  )}

                  {selectedRole === 'customer' && (
                    <div className="space-y-3 rounded-2xl border border-[#DCEAE1] bg-[#F4FAF6]/70 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#1F241F]">
                          {lang === 'en'
                            ? 'Delivery Address & Google Maps Location *'
                            : 'ವಿತರಣಾ ವಿಳಾಸ ಮತ್ತು ಗೂಗಲ್ ನಕ್ಷೆ ಸ್ಥಳ *'}
                        </span>
                        <span className="rounded-full bg-[#EAF5EE] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#236B48]">
                          {lang === 'en' ? 'Mandatory' : 'ಕಡ್ಡಾಯ'}
                        </span>
                      </div>

                      <ShopLocationMapPicker
                        lang={lang}
                        mode="customer"
                        autoDetectOnMount
                        value={customerLocation}
                        onChange={(nextLoc) => {
                          setCustomerLocation(nextLoc);
                          if (nextLoc.formattedAddress.trim()) {
                            setAddress(nextLoc.formattedAddress.trim());
                          }
                        }}
                      />

                      <div>
                        <label
                          htmlFor="reg-address"
                          className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                        >
                          {lang === 'en'
                            ? 'Complete Delivery Address (House/Flat No., Street, Area, City) *'
                            : 'ಸಂಪೂರ್ಣ ವಿತರಣಾ ವಿಳಾಸ (ಮನೆ ಸಂಖ್ಯೆ, ರಸ್ತೆ, ಬಡಾವಣೆ, ನಗರ) *'}
                        </label>
                        <div className="relative">
                          <MapPin className="w-4 h-4 text-[#236B48] absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            id="reg-address"
                            type="text"
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            required
                            minLength={8}
                            placeholder="e.g. #42, 4th Main, Gandhi Bazaar, Shivamogga"
                            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-[#DCE6DF] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-[#4E5C54]">
                          {lang === 'en'
                            ? 'Used to show exact distances to nearby KiranaSetu shops and verify home delivery availability. You can update this anytime in your profile.'
                            : 'ಹತ್ತಿರದ ಅಂಗಡಿಗಳ ನಿಖರ ದೂರ ಮತ್ತು ವಿತರಣಾ ಲಭ್ಯತೆಯನ್ನು ತೋರಿಸಲು ಬಳಸಲಾಗುತ್ತದೆ.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {errorMsg && (
                    <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  {providerDisabled && (
                    <div className="rounded-xl border border-[#EED9B7] bg-[#FEF9EE] p-3.5 text-xs text-[#7A4D08] space-y-2">
                      <p className="font-semibold">
                        One-time Firebase Console setup required:
                      </p>
                      <ol className="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed">
                        <li>
                          Open Firebase Console → Authentication → Sign-in method.
                        </li>
                        <li>
                          Select <strong>Email/Password</strong>, toggle{' '}
                          <strong>Enable</strong>, and click <strong>Save</strong>.
                        </li>
                        <li>Return here to register your account.</li>
                      </ol>
                      <a
                        href={FIREBASE_AUTH_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#236B48] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1B5539]"
                      >
                        <span>Open Firebase Sign-In Providers</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3 px-4 rounded-xl bg-[#236B48] hover:bg-[#1B5539] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <UserPlus className="w-4 h-4" />
                    )}
                    <span>
                      {busy
                        ? lang === 'en'
                          ? 'Creating account...'
                          : 'ಖಾತೆ ರಚಿಸಲಾಗುತ್ತಿದೆ...'
                        : isOwnerSelected
                          ? lang === 'en'
                            ? 'Register as Shop Owner'
                            : 'ಅಂಗಡಿ ಮಾಲೀಕರಾಗಿ ನೋಂದಾಯಿಸಿ'
                          : lang === 'en'
                            ? 'Register as Customer'
                            : 'ಗ್ರಾಹಕರಾಗಿ ನೋಂದಾಯಿಸಿ'}
                    </span>
                  </button>

                  <p className="text-center text-xs text-[#5F645E] pt-1">
                    {lang === 'en'
                      ? 'Already have an account? '
                      : 'ಈಗಾಗಲೇ ಖಾತೆ ಇದೆಯೇ? '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-[#236B48] hover:underline cursor-pointer"
                    >
                      {lang === 'en' ? 'Sign in' : 'ಲಾಗಿನ್ ಮಾಡಿ'}
                    </button>
                  </p>
                </form>
              )}

              {/* ── FORGOT PASSWORD FORM ── */}
              {mode === 'forgot' && (
                <div className="space-y-4">
                  {resetSentTo ? (
                    <div className="rounded-2xl border border-[#C5DEC9] bg-[#EAF5EE] p-5 text-center space-y-3">
                      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#236B48]">
                        <CheckCircle2 className="h-6 w-6" />
                      </span>
                      <div>
                        <h3 className="font-display text-base font-semibold text-[#1F241F]">
                          {lang === 'en'
                            ? 'Password Reset Email Sent'
                            : 'ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸುವ ಇಮೇಲ್ ಕಳುಹಿಸಲಾಗಿದೆ'}
                        </h3>
                        <p className="mt-1 text-xs text-[#3F5347] leading-relaxed">
                          {lang === 'en'
                            ? `If an account exists for ${resetSentTo}, a password reset link has been sent. Please check your inbox and spam folder.`
                            : `${resetSentTo} ಗೆ ಖಾತೆ ಇದ್ದರೆ ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸುವ ಲಿಂಕ್ ಕಳುಹಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಇನ್‌ಬಾಕ್ಸ್ ಪರಿಶೀಲಿಸಿ.`}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => switchMode('login')}
                          className="rounded-xl bg-[#236B48] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1B5539] cursor-pointer"
                        >
                          {lang === 'en' ? 'Return to Sign In' : 'ಲಾಗಿನ್‌ಗೆ ಹಿಂತಿರುಗಿ'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setResetSentTo(null)}
                          className="rounded-xl border border-[#C5DEC9] bg-white px-4 py-2 text-xs font-semibold text-[#236B48] hover:bg-[#F4FAF6] cursor-pointer"
                        >
                          {lang === 'en' ? 'Try Another Email' : 'ಬೇರೆ ಇಮೇಲ್ ಪ್ರಯತ್ನಿಸಿ'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleForgotSubmit} className="space-y-4">
                      <p className="text-xs text-[#5F645E] leading-relaxed">
                        {lang === 'en'
                          ? 'Enter the email address associated with your Customer or Shop Owner account and we will send you a link to reset your password.'
                          : 'ನಿಮ್ಮ ಗ್ರಾಹಕ ಅಥವಾ ಅಂಗಡಿ ಮಾಲೀಕ ಖಾತೆಯ ಇಮೇಲ್ ವಿಳಾಸವನ್ನು ನಮೂದಿಸಿ. ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸಲು ಲಿಂಕ್ ಕಳುಹಿಸುತ್ತೇವೆ.'}
                      </p>

                      <div>
                        <label
                          htmlFor="forgot-email"
                          className="block text-xs font-semibold text-[#1F241F] mb-1.5"
                        >
                          {lang === 'en' ? 'Email Address' : 'ಇಮೇಲ್ ವಿಳಾಸ'}
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-[#5F645E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            id="forgot-email"
                            type="email"
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="you@example.com"
                            required
                            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#FCFBF7] border border-[#ECE7DC] text-sm text-[#1F241F] placeholder:text-[#5F645E]/55 focus:outline-none focus:border-[#236B48]"
                          />
                        </div>
                      </div>

                      {errorMsg && (
                        <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{errorMsg}</span>
                        </div>
                      )}

                      {providerDisabled && (
                        <div className="rounded-xl border border-[#EED9B7] bg-[#FEF9EE] p-3.5 text-xs text-[#7A4D08] space-y-2">
                          <p className="font-semibold">
                            Enable Email/Password in Firebase Console first:
                          </p>
                          <a
                            href={FIREBASE_AUTH_PROVIDERS_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#236B48] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1B5539]"
                          >
                            <span>Open Firebase Sign-In Providers</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full py-3 px-4 rounded-xl bg-[#236B48] hover:bg-[#1B5539] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                      >
                        {busy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Mail className="w-4 h-4" />
                        )}
                        <span>
                          {busy
                            ? lang === 'en'
                              ? 'Sending reset link...'
                              : 'ಕಳುಹಿಸಲಾಗುತ್ತಿದೆ...'
                            : lang === 'en'
                              ? 'Send Password Reset Email'
                              : 'ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸುವ ಇಮೇಲ್ ಕಳುಹಿಸಿ'}
                        </span>
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
