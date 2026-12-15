import { PositionedImage } from '@/components/ui/PositionedImage';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  TouchableOpacity, Image, Modal, Pressable,
  ActivityIndicator, RefreshControl, FlatList, Dimensions,
} from 'react-native';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const PROMO_CARD_WIDTH = SCREEN_WIDTH - 40;
import { useTheme } from '@/context/ThemeContext';
import { useCart } from '@/context/CartContext';
import { useAddress } from '@/context/AddressContext';
import { useStateFilter } from '@/context/StateContext';
import { NIGERIA_STATES } from '@/constants/nigeriaStates';
import { BottomNav } from '@/components/layout/BottomNav';
import { TourTarget, useAutoTour } from '@/components/tour/TourTarget';
import { router } from 'expo-router';
import { NotificationBell } from '@/components/NotificationBell';
import { Ionicons } from '@expo/vector-icons';
import { FontAwesome } from '@expo/vector-icons';
import { MaterialIcons } from '@expo/vector-icons';
import { radius, spacing, shadows } from '@/theme';
import api from '@/services/api';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Platform-default promo cards (shown when no vendor promos are live)
const PLATFORM_PROMOS = [
  { id: 'p1', tag: 'LIMITED TIME',  headline: 'Get 50% off\nyour first order!',        code: 'FIRST50',  codeLabel: 'Use:',   bg: '#CC3D0E' },
  { id: 'p2', tag: 'FREE DELIVERY', headline: 'Free delivery on\norders over ₦5,000',  code: 'FREESHIP', codeLabel: 'Use:',   bg: '#1A7F5A' },
  { id: 'p3', tag: 'WEEKEND DEAL',  headline: '20% off all\ngrocery orders',            code: 'WKEND20',  codeLabel: 'Use:',   bg: '#5B3EC8' },
  { id: 'p4', tag: 'REFER A FRIEND',headline: 'Give a free delivery,\nget one free',    code: '',        codeLabel: 'Share:', bg: '#0A6E8A' },
];

interface VendorPromo {
  id: string;
  title: string;
  imageUrl: string;
  imagePosition?: string | null;
  code: string | null;
  vendor: { businessName: string };
}

type CarouselItem =
  | { kind: 'platform'; id: string; tag: string; headline: string; code: string; codeLabel: string; bg: string }
  | { kind: 'vendor';   id: string; title: string; imageUrl: string; code: string | null; vendorName: string };

const TOP_CATEGORIES = [
  { id: 'all',        label: 'All',      icon: '🏠' },
  { id: 'RESTAURANT', label: 'Food',     icon: '🍛' },
  { id: 'EMART',      label: 'EMART',    icon: '🛒' },
  { id: 'PHARMACY',   label: 'Pharmacy', icon: '💊' },
  { id: 'BAKERY',     label: 'Bakery',   icon: '🥐' },
  { id: 'DRINKS',     label: 'Drinks',   icon: '🥤' },
  { id: 'BUTCHER',    label: 'Butcher',  icon: '🥩' },
  { id: 'GAS',        label: 'Gas',      icon: '🔥' },
];

const EMART_PRODUCT_CATS = [
  { id: 'Alcohol & Cigarettes', icon: '🍺' },
  { id: 'Snacks',               icon: '🍿' },
  { id: 'Drinks',               icon: '🥤' },
  { id: 'Water',                icon: '💧' },
  { id: 'Fruits & Vegetables',  icon: '🥦' },
  { id: 'Food',                 icon: '🍚' },
  { id: 'Meat & Chicken',       icon: '🍗' },
  { id: 'Basic Food',           icon: '🥫' },
  { id: 'Dairy & Breakfast',    icon: '🥛' },
  { id: 'Bakery',               icon: '🥐' },
  { id: 'Ice Cream',            icon: '🍦' },
  { id: 'Fit & Form',           icon: '💪' },
  { id: 'Home Care',            icon: '🧹' },
  { id: 'Home Life',            icon: '🏡' },
  { id: 'Personal Care',        icon: '🧴' },
  { id: 'Technology',           icon: '📱' },
  { id: 'Sexual Health',        icon: '❤️' },
  { id: 'Baby',                 icon: '👶' },
  { id: 'Clothing',             icon: '👕' },
  { id: 'Stationery',           icon: '📝' },
  { id: 'Pets',                 icon: '🐾' },
];

const CATEGORY_LABEL: Record<string, string> = {
  RESTAURANT: 'Restaurant',
  EMART:      'EMART Mart',
  PHARMACY:   'Pharmacy',
  BAKERY:     'Bakery',
  DRINKS:     'Drinks',
  BUTCHER:    'Butcher',
  GAS:        'Gas',
};

type VerificationBadge = 'UNVERIFIED' | 'ID_VERIFIED' | 'BUSINESS_VERIFIED' | 'PREMIUM_VERIFIED';

interface Vendor {
  id: string;
  businessName: string;
  category: string;
  rating: number;
  totalRatings: number;
  logo: string | null;
  logoPosition?: string | null;
  coverImage: string | null;
  coverPosition?: string | null;
  isOpen: boolean;
  distanceKm: number | null;
  estimatedMinutes: number | null;
  minOrderPrice: number;
  verificationBadge: VerificationBadge;
  phoneVerified?: boolean;
}

interface BrowseItem {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image: string | null;
  imagePosition?: string | null;
  category: string | null;
  vendor: { id: string; businessName: string; logo: string | null; city: string; isOpen: boolean };
}

type SortOption = 'default' | 'rating' | 'nearest' | 'fastest';

const SORT_OPTIONS: { id: SortOption; label: string }[] = [
  { id: 'default', label: 'Recommended' },
  { id: 'rating',  label: 'Top rated' },
  { id: 'nearest', label: 'Nearest' },
  { id: 'fastest', label: 'Fastest delivery' },
];

function matchCat(vendorCat: string, selected: string): boolean {
  if (selected === 'all') return true;
  return vendorCat === selected;
}

function fmtPrice(n: number) {
  return '₦' + n.toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function deriveTag(v: Vendor): string | null {
  if (v.rating >= 4.8 && v.totalRatings >= 5) return 'Top Rated';
  if (v.estimatedMinutes !== null && v.estimatedMinutes <= 20) return 'Fast';
  return null;
}

function formatTime(mins: number | null): string {
  if (mins === null) return 'Varies';
  return `${mins}–${mins + 10} min`;
}

const TYPE_ICONS: Record<string, any> = { home: 'home', work: 'business', other: 'location-on' };

const BADGE_META: Record<string, { label: string; color: string }> = {
  ID_VERIFIED:       { label: 'ID Verified',       color: '#1A9E5F' },
  BUSINESS_VERIFIED: { label: 'Biz Verified',      color: '#1A7FBF' },
  PREMIUM_VERIFIED:  { label: 'Premium',            color: '#C49A00' },
};

function VerifBadge({ badge }: { badge: string }) {
  const meta = BADGE_META[badge];
  if (!meta) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: meta.color + '18', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 }}>
      <Ionicons name="shield-checkmark" size={10} color={meta.color} />
      <Text style={{ fontSize: 9, fontWeight: '700', color: meta.color, fontFamily: 'PlusJakartaSans_700Bold' }}>{meta.label}</Text>
    </View>
  );
}

export default function HomeScreen() {
  const { theme: T } = useTheme();
  const insets = useSafeAreaInsets();
  const { count } = useCart();
  const { addresses, selected, selectAddress } = useAddress();
  const { selectedState, detectedState, isManual, locationStatus, setManualState, followMyLocation, stateLoaded } = useStateFilter();

  const [activeCat,      setActiveCat]      = useState('all');
  const [activeEmartCat, setActiveEmartCat] = useState<string | null>(null);
  const [emartItems,     setEmartItems]     = useState<BrowseItem[]>([]);
  const [browseLoading,  setBrowseLoading]  = useState(false);
  const [addrModal,    setAddrModal]    = useState(false);
  const [stateModal,   setStateModal]   = useState(false);
  const [filterModal,  setFilterModal]  = useState(false);
  const [openNowOnly,  setOpenNowOnly]  = useState(false);
  const [sortBy,       setSortBy]       = useState<SortOption>('default');
  const [vendors,      setVendors]      = useState<Vendor[]>([]);
  const [failedCovers, setFailedCovers] = useState<Set<string>>(new Set());
  const [loading,      setLoading]      = useState(true);
  const [refreshing,   setRefreshing]   = useState(false);
  const [activePromo,  setActivePromo]  = useState(0);
  const [vendorPromos, setVendorPromos] = useState<VendorPromo[]>([]);
  const [referralCode, setReferralCode] = useState('');
  const promoRef = useRef<FlatList>(null);

  // Waits until a state is in effect: the state picker may open on top of the screen first.
  useAutoTour('customer.home', !loading && !!selectedState && !stateModal && !addrModal && !filterModal);
  const isUserScrolling = useRef(false);

  // Open the state picker only when location gave us nothing to go on (denied/unavailable, no saved state).
  useEffect(() => {
    if (stateLoaded && !selectedState && locationStatus !== 'detecting') setStateModal(true);
  }, [stateLoaded, selectedState, locationStatus]);

  // The "Refer a friend" card surfaces the signed-in user's own referral code to share.
  const platformCards: CarouselItem[] = PLATFORM_PROMOS.map(p => ({
    kind: 'platform' as const,
    ...p,
    code: p.id === 'p4' ? referralCode : p.code,
  }));

  const carouselItems: CarouselItem[] = vendorPromos.length > 0
    ? [
        ...vendorPromos.map(p => ({
          kind: 'vendor' as const,
          id: p.id, title: p.title, imageUrl: p.imageUrl,
          code: p.code, vendorName: p.vendor.businessName,
        })),
        ...platformCards,
      ]
    : platformCards;

  const fetchPromos = useCallback(async () => {
    try {
      const params = selectedState ? { state: selectedState } : {};
      const res = await api.get('/vendors/active-promotions', { params });
      setVendorPromos(res.data.data ?? []);
    } catch {}
  }, [selectedState]);

  useEffect(() => { if (stateLoaded) fetchPromos(); }, [fetchPromos, stateLoaded]);

  useEffect(() => {
    api.get('/referral')
      .then(res => setReferralCode(res.data?.data?.code ?? ''))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      if (isUserScrolling.current) return;
      setActivePromo(prev => {
        const next = (prev + 1) % carouselItems.length;
        promoRef.current?.scrollToIndex({ index: next, animated: true });
        return next;
      });
    }, 3500);
    return () => clearInterval(interval);
  }, [carouselItems.length]);

  const fetchVendors = useCallback(async () => {
    try {
      // The API pages at 20 by default; ask for the selected category directly so a
      // vendor in a small category (e.g. the only pharmacy) is not cut off the first page.
      const params: Record<string, string | number> = { limit: 100 };
      if (selectedState) params.state = selectedState;
      if (activeCat !== 'all') params.category = activeCat;
      const res = await api.get('/vendors', { params });
      setVendors(res.data.data ?? []);
    } catch {
      // show whatever we have (or empty list)
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedState, activeCat]);

  useEffect(() => { if (stateLoaded) fetchVendors(); }, [fetchVendors, stateLoaded]);

  const fetchEmartItems = useCallback(async (category: string) => {
    setBrowseLoading(true);
    try {
      const params: Record<string, string> = { vendorCategory: 'EMART', itemCategory: category };
      if (selectedState) params.state = selectedState;
      const res = await api.get('/vendors/browse-items', { params });
      setEmartItems(res.data.data ?? []);
    } catch {
      setEmartItems([]);
    } finally {
      setBrowseLoading(false);
    }
  }, [selectedState]);

  const handleTopCatChange = useCallback((catId: string) => {
    setActiveCat(catId);
    setActiveEmartCat(null);
    setEmartItems([]);
  }, []);

  const handleEmartCatSelect = useCallback((cat: string) => {
    if (activeEmartCat === cat) {
      setActiveEmartCat(null);
      setEmartItems([]);
      return;
    }
    setActiveEmartCat(cat);
    fetchEmartItems(cat);
  }, [activeEmartCat, fetchEmartItems]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    if (activeEmartCat) fetchEmartItems(activeEmartCat);
    else fetchVendors();
  }, [fetchVendors, fetchEmartItems, activeEmartCat]);

  const handleStateSelect = useCallback(async (stateName: string) => {
    await setManualState(stateName);
    setStateModal(false);
    setLoading(true);
    setActivePromo(0);
  }, [setManualState]);

  const handleUseMyLocation = useCallback(async () => {
    await followMyLocation();
    setStateModal(false);
    setLoading(true);
    setActivePromo(0);
  }, [followMyLocation]);

  const hasAddresses = addresses.length > 0;
  const catFiltered = vendors.filter(v => matchCat(v.category, activeCat));
  const filtered = catFiltered
    .filter(v => !openNowOnly || v.isOpen)
    .sort((a, b) => {
      if (sortBy === 'rating') return b.rating - a.rating;
      if (sortBy === 'nearest') {
        if (a.distanceKm == null) return b.distanceKm == null ? 0 : 1;
        if (b.distanceKm == null) return -1;
        return a.distanceKm - b.distanceKm;
      }
      if (sortBy === 'fastest') {
        if (a.estimatedMinutes == null) return b.estimatedMinutes == null ? 0 : 1;
        if (b.estimatedMinutes == null) return -1;
        return a.estimatedMinutes - b.estimatedMinutes;
      }
      return 0;
    });
  const filtersActive = openNowOnly || sortBy !== 'default';
  const showingBrowse = activeCat === 'EMART' && activeEmartCat !== null;

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 20 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={T.primary} colors={[T.primary]} />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={{ gap: 2 }}>
            {/* State selector */}
            <TourTarget id="customer.state">
            <TouchableOpacity onPress={() => setStateModal(true)} activeOpacity={0.75}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name={isManual ? 'location-sharp' : 'navigate'} size={14} color={T.primary} />
                <Text style={[styles.locationLabel, { color: T.textSec }]}>{isManual ? 'Browsing' : 'Delivering in'}</Text>
                <Ionicons name="chevron-down" size={12} color={T.textSec} />
              </View>
              <Text style={[styles.locationCity, { color: T.text }]} numberOfLines={1}>
                {selectedState ?? (locationStatus === 'detecting' ? 'Finding you…' : 'Select State')}
              </Text>
            </TouchableOpacity>
            </TourTarget>

            {/* Deliver-to address (secondary row) */}
            {hasAddresses && selected && (
              <TouchableOpacity onPress={() => setAddrModal(true)} activeOpacity={0.75}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                  <Ionicons name="location-outline" size={11} color={T.textMuted} />
                  <Text style={[styles.addrSubLabel, { color: T.textMuted }]} numberOfLines={1}>
                    {selected.label} · {selected.address}
                  </Text>
                  <Ionicons name="chevron-down" size={10} color={T.textMuted} />
                </View>
              </TouchableOpacity>
            )}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <NotificationBell route="/notifications" />
            <TourTarget id="customer.cart">
            <TouchableOpacity onPress={() => router.push('/cart')} style={[styles.cartBtn, { backgroundColor: T.surface }]}>
              <Ionicons name="cart-outline" size={20} color={T.text} />
              {count > 0 && (
                <View style={[styles.cartBadge, { backgroundColor: T.primary }]}>
                  <Text style={styles.cartBadgeText}>{count}</Text>
                </View>
              )}
            </TouchableOpacity>
            </TourTarget>
          </View>
        </View>

        {/* Search bar + filter */}
        <View style={styles.searchRow}>
          <TourTarget id="customer.search" style={{ flex: 1 }}>
          <TouchableOpacity onPress={() => router.push('/search')} activeOpacity={0.8} style={[styles.searchBar, { backgroundColor: T.surface, borderColor: T.border }]}>
            <Ionicons name="search-outline" size={18} color={T.textMuted} />
            <Text style={[styles.searchPlaceholder, { color: T.textMuted }]}>Search for food or restaurant...</Text>
          </TouchableOpacity>
          </TourTarget>
          <TouchableOpacity
            onPress={() => setFilterModal(true)}
            style={[styles.filterBtn, { backgroundColor: T.surface, borderColor: filtersActive ? T.primary : T.border }]}
          >
            <Ionicons name="options-outline" size={20} color={filtersActive ? T.primary : T.text} />
            {filtersActive && <View style={[styles.filterDot, { backgroundColor: T.primary, borderColor: T.surface }]} />}
          </TouchableOpacity>
        </View>

        {/* Promo carousel */}
        <FlatList
          ref={promoRef}
          data={carouselItems}
          keyExtractor={item => item.id}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          bounces={false}
          style={{ marginBottom: 10 }}
          onScrollBeginDrag={() => { isUserScrolling.current = true; }}
          onMomentumScrollEnd={e => {
            const index = Math.round(e.nativeEvent.contentOffset.x / PROMO_CARD_WIDTH);
            setActivePromo(index);
            isUserScrolling.current = false;
          }}
          renderItem={({ item }) => {
            if (item.kind === 'vendor') {
              return (
                <View style={[styles.promoBanner, { width: PROMO_CARD_WIDTH, padding: 0, overflow: 'hidden' }]}>
                  <PositionedImage uri={item.imageUrl} position={item.imagePosition} style={StyleSheet.absoluteFill} />
                  {item.code && (
                    <View style={[styles.promoCode, { backgroundColor: 'rgba(0,0,0,0.45)' }]}>
                      <Text style={styles.promoCodeText}>Use: {item.code}</Text>
                    </View>
                  )}
                </View>
              );
            }
            return (
              <View style={[styles.promoBanner, { backgroundColor: item.bg, width: PROMO_CARD_WIDTH }]}>
                <Text style={styles.promoTag}>{item.tag}</Text>
                <Text style={styles.promoHeadline}>{item.headline}</Text>
                {item.code ? (
                  <View style={[styles.promoCode, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                    <Text style={styles.promoCodeText}>{item.codeLabel} {item.code}</Text>
                  </View>
                ) : null}
              </View>
            );
          }}
        />

        {/* Promo dot indicators */}
        <View style={styles.promoDots}>
          {carouselItems.map((_, i) => (
            <TouchableOpacity
              key={i}
              onPress={() => {
                promoRef.current?.scrollToIndex({ index: i, animated: true });
                setActivePromo(i);
              }}
              style={[
                styles.promoDot,
                i === activePromo
                  ? { backgroundColor: T.primary, width: 20 }
                  : { backgroundColor: T.border },
              ]}
            />
          ))}
        </View>

        {/* Categories */}
        <Text style={[styles.sectionTitle, { color: T.text }]}>Categories</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categories}>
          {TOP_CATEGORIES.map(c => (
            <TouchableOpacity
              key={c.id}
              onPress={() => handleTopCatChange(c.id)}
              style={[
                styles.catChip,
                { backgroundColor: activeCat === c.id ? T.primary : T.surface, borderColor: T.border,
                  borderWidth: activeCat === c.id ? 0 : 1 },
              ]}
            >
              <Text style={styles.catIcon}>{c.icon}</Text>
              <Text style={[styles.catLabel, { color: activeCat === c.id ? '#fff' : T.textSec }]}>{c.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {/* EMART product category row */}
        {activeCat === 'EMART' && (
          <>
            <Text style={[styles.sectionTitle, { color: T.text, fontSize: 14 }]}>Browse by category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.categories, { marginBottom: 16 }]}>
              {EMART_PRODUCT_CATS.map(c => (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => handleEmartCatSelect(c.id)}
                  style={[
                    styles.catChip,
                    { backgroundColor: activeEmartCat === c.id ? '#FF521B22' : T.surface,
                      borderColor: activeEmartCat === c.id ? T.primary : T.border,
                      borderWidth: 1 },
                  ]}
                >
                  <Text style={styles.catIcon}>{c.icon}</Text>
                  <Text style={[styles.catLabel, { color: activeEmartCat === c.id ? T.primary : T.textSec }]}>{c.id}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </>
        )}

        {/* Section header */}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <Text style={[styles.sectionTitle, { color: T.text, marginBottom: 0 }]}>
            {showingBrowse
              ? activeEmartCat
              : selectedState ? `Vendors in ${selectedState}${isManual ? '' : ' (near you)'}` : 'All Vendors'}
          </Text>
          {!showingBrowse && (
            <TouchableOpacity onPress={() => router.push('/search')}>
              <Text style={{ fontSize: 13, color: T.primary, fontWeight: '600' }}>See All</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Browse items view (EMART product category selected) */}
        {showingBrowse ? (
          browseLoading ? (
            <ActivityIndicator color={T.primary} style={{ marginTop: 32 }} />
          ) : emartItems.length === 0 ? (
            <View style={[styles.emptyState, { backgroundColor: T.surface, borderColor: T.border }]}>
              <Text style={{ fontSize: 32, marginBottom: 8 }}>🛒</Text>
              <Text style={[styles.emptyText, { color: T.textSec }]}>
                No {activeEmartCat} items available{selectedState ? ` in ${selectedState}` : ''} yet.
              </Text>
            </View>
          ) : (
            emartItems.map(item => (
              <TouchableOpacity
                key={item.id}
                onPress={() => router.push({ pathname: '/vendor/[id]', params: { id: item.vendor.id } })}
                activeOpacity={0.9}
                style={[styles.browseCard, { backgroundColor: T.surface, borderColor: T.border, ...shadows.card }]}
              >
                {item.image ? (
                  <PositionedImage uri={item.image} position={item.imagePosition} style={styles.browseImg} />
                ) : (
                  <View style={[styles.browseImg, { backgroundColor: T.surface2, alignItems: 'center', justifyContent: 'center' }]}>
                    <Text style={{ fontSize: 28 }}>🛒</Text>
                  </View>
                )}
                <View style={{ flex: 1, padding: 12 }}>
                  <Text style={[styles.vendorName, { color: T.text, fontSize: 14 }]} numberOfLines={1}>{item.name}</Text>
                  {item.description ? (
                    <Text style={[{ fontSize: 12, color: T.textSec, marginTop: 2 }]} numberOfLines={1}>{item.description}</Text>
                  ) : null}
                  <Text style={[{ fontSize: 14, fontWeight: '700', color: T.primary, marginTop: 4 }]}>{fmtPrice(item.price)}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
                    {item.vendor.logo ? (
                      <Image source={{ uri: item.vendor.logo }} style={{ width: 18, height: 18, borderRadius: 4 }} />
                    ) : (
                      <Text style={{ fontSize: 14 }}>🏪</Text>
                    )}
                    <Text style={[{ fontSize: 11, color: T.textSec, flex: 1 }]} numberOfLines={1}>{item.vendor.businessName}</Text>
                    <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999,
                      backgroundColor: item.vendor.isOpen ? '#E8F8F1' : '#FEE2E2' }}>
                      <Text style={{ fontSize: 10, fontWeight: '700',
                        color: item.vendor.isOpen ? '#065F46' : '#991B1B' }}>
                        {item.vendor.isOpen ? 'Open' : 'Closed'}
                      </Text>
                    </View>
                  </View>
                </View>
              </TouchableOpacity>
            ))
          )
        ) : (
          /* Vendor list view */
          loading ? (
          <ActivityIndicator color={T.primary} style={{ marginTop: 32 }} />
        ) : filtered.length === 0 ? (
          <View style={[styles.emptyState, { backgroundColor: T.surface, borderColor: T.border }]}>
            <Text style={{ fontSize: 32, marginBottom: 8 }}>🏙️</Text>
            <Text style={[styles.emptyText, { color: T.textSec }]}>
              {catFiltered.length > 0
                ? 'No vendors match these filters — try adjusting them.'
                : selectedState
                  ? `No vendors in ${selectedState} yet — check back soon!`
                  : 'No vendors available yet'}
            </Text>
          </View>
        ) : (
          <View style={styles.vendorGrid}>
            {filtered.map(v => {
              const tag = deriveTag(v);
              const coverFailed = failedCovers.has(v.id);
              return (
                <TouchableOpacity
                  key={v.id}
                  onPress={() => router.push({ pathname: '/vendor/[id]', params: { id: v.id } })}
                  activeOpacity={0.9}
                  style={[styles.vendorCard, { backgroundColor: T.surface, borderColor: T.border, ...shadows.card }]}
                >
                  <View style={{ position: 'relative' }}>
                    {v.coverImage && !coverFailed ? (
                      <PositionedImage
                        uri={v.coverImage}
                        position={v.coverPosition}
                        style={styles.vendorImage}
                        onError={() => setFailedCovers(prev => new Set(prev).add(v.id))}
                      />
                    ) : (
                      <View style={[styles.vendorImage, { backgroundColor: T.surface2, alignItems: 'center', justifyContent: 'center' }]}>
                        <Text style={{ fontSize: 32 }}>🍽️</Text>
                      </View>
                    )}
                    {tag && (
                      <View style={[styles.vendorTag, { backgroundColor: T.primary }]}>
                        <Text style={styles.vendorTagText}>{tag}</Text>
                      </View>
                    )}
                    {!v.isOpen && (
                      <View style={styles.closedOverlay}>
                        <Text style={styles.closedText}>Closed</Text>
                      </View>
                    )}
                  </View>
                  <View style={styles.vendorInfo}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      {v.logo ? (
                        <PositionedImage uri={v.logo} position={v.logoPosition} style={[styles.vendorLogo, { borderColor: T.border }]} />
                      ) : (
                        <View style={[styles.vendorLogo, { backgroundColor: T.primaryTint, borderColor: T.border, alignItems: 'center', justifyContent: 'center' }]}>
                          <Text style={{ fontSize: 15 }}>🍽️</Text>
                        </View>
                      )}
                      <View style={[styles.arrowBtn, { backgroundColor: T.primary }]}>
                        <FontAwesome name="angle-right" size={14} color="#fff" />
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                      <Text style={[styles.vendorName, { color: T.text }]} numberOfLines={1}>{v.businessName}</Text>
                      {v.verificationBadge !== 'UNVERIFIED' && (
                        <VerifBadge badge={v.verificationBadge} />
                      )}
                      {v.phoneVerified && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: T.success + '18', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 }}>
                          <Ionicons name="call" size={10} color={T.success} />
                          <Text style={{ fontSize: 9, fontWeight: '700', color: T.success, fontFamily: 'PlusJakartaSans_700Bold' }}>Phone Verified</Text>
                        </View>
                      )}
                    </View>
                    <Text style={[styles.vendorCat, { color: T.textSec }]} numberOfLines={1}>{CATEGORY_LABEL[v.category] ?? v.category}</Text>
                    <View style={styles.vendorMeta}>
                      <Text style={[styles.metaText, { color: T.text }]}>⭐ {v.rating.toFixed(1)}</Text>
                      <View style={[styles.metaDot, { backgroundColor: T.border }]} />
                      <Text style={[styles.metaText, { color: T.textSec }]} numberOfLines={1}>⚡ {formatTime(v.estimatedMinutes)}</Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )
        )}
      </ScrollView>

      <TourTarget id="customer.nav">
      <BottomNav active="home" onPress={(tab) => {
        if (tab === 'orders') router.push('/orders');
        if (tab === 'favorites') router.push('/favorites');
        if (tab === 'profile') router.push('/profile');
      }} />
      </TourTarget>

      {/* Address picker modal */}
      <Modal visible={addrModal} transparent animationType="slide">
        <Pressable style={styles.modalBackdrop} onPress={() => setAddrModal(false)} />
        <View style={[styles.modalSheet, { backgroundColor: T.surface }]}>
          <View style={styles.modalHandle} />
          <Text style={[styles.modalTitle, { color: T.text }]}>Deliver to</Text>

          {addresses.map(addr => {
            const isActive = addr.id === selected?.id;
            return (
              <TouchableOpacity
                key={addr.id}
                onPress={() => { selectAddress(addr.id); setAddrModal(false); }}
                activeOpacity={0.75}
                style={[
                  styles.addrRow,
                  { borderColor: isActive ? T.primary : T.border,
                    backgroundColor: isActive ? T.primaryTint : T.surface2 },
                ]}
              >
                <View style={[styles.addrIconWrap, { backgroundColor: isActive ? T.primary : T.surface3 }]}>
                  <MaterialIcons name={TYPE_ICONS[addr.type]} size={18} color={isActive ? '#fff' : T.textSec} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.addrLabel, { color: T.text }]}>{addr.label}</Text>
                  <Text style={[styles.addrText, { color: T.textSec }]} numberOfLines={1}>{addr.address}</Text>
                </View>
                {isActive && <Ionicons name="checkmark-circle" size={20} color={T.primary} />}
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            onPress={() => { setAddrModal(false); router.push('/saved-addresses'); }}
            style={[styles.manageBtn, { borderColor: T.border }]}
            activeOpacity={0.75}
          >
            <Ionicons name="add-circle-outline" size={18} color={T.primary} />
            <Text style={[styles.manageBtnText, { color: T.primary }]}>Manage Addresses</Text>
          </TouchableOpacity>
        </View>
      </Modal>

      {/* State picker modal */}
      <Modal visible={stateModal} transparent animationType="slide">
        {/* Only dismissible once a state is in effect */}
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => { if (selectedState) setStateModal(false); }}
        />
        <View style={[styles.modalSheet, { backgroundColor: T.surface, paddingBottom: 40 }]}>
          <View style={styles.modalHandle} />
          <Text style={[styles.modalTitle, { color: T.text }]}>Choose a State</Text>
          <Text style={[{ fontSize: 13, color: T.textSec, marginBottom: 8 }]}>
            You see vendors near you by default. Pick another state to order for someone there; delivery stays within that state.
          </Text>

          <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 420 }}>
            <TouchableOpacity
              onPress={handleUseMyLocation}
              activeOpacity={0.75}
              style={[
                styles.cityRow,
                { borderColor: !isManual ? T.primary : T.border,
                  backgroundColor: !isManual ? T.primaryTint : T.surface2 },
              ]}
            >
              <View style={[styles.cityIconWrap, { backgroundColor: !isManual ? T.primary : T.surface3 }]}>
                <Ionicons name="navigate" size={16} color={!isManual ? '#fff' : T.textSec} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cityName, { color: T.text }]}>My location</Text>
                <Text style={[styles.cityState, { color: T.textSec }]}>
                  {locationStatus === 'detecting' ? 'Finding you…'
                    : detectedState ? detectedState
                    : locationStatus === 'denied' ? 'Location is off. Allow it in Settings.'
                    : 'Could not work out your state'}
                </Text>
              </View>
              {!isManual && <Ionicons name="checkmark-circle" size={20} color={T.primary} />}
            </TouchableOpacity>

            {NIGERIA_STATES.map(name => {
              const isActive = isManual && name === selectedState;
              return (
                <TouchableOpacity
                  key={name}
                  onPress={() => handleStateSelect(name)}
                  activeOpacity={0.75}
                  style={[
                    styles.cityRow,
                    { borderColor: isActive ? T.primary : T.border,
                      backgroundColor: isActive ? T.primaryTint : T.surface2 },
                  ]}
                >
                  <View style={[styles.cityIconWrap, { backgroundColor: isActive ? T.primary : T.surface3 }]}>
                    <Ionicons name="location-sharp" size={16} color={isActive ? '#fff' : T.textSec} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cityName, { color: T.text }]}>{name}</Text>
                  </View>
                  {isActive && <Ionicons name="checkmark-circle" size={20} color={T.primary} />}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </Modal>

      {/* Filter & sort modal */}
      <Modal visible={filterModal} transparent animationType="slide">
        <Pressable style={styles.modalBackdrop} onPress={() => setFilterModal(false)} />
        <View style={[styles.modalSheet, { backgroundColor: T.surface }]}>
          <View style={styles.modalHandle} />
          <Text style={[styles.modalTitle, { color: T.text }]}>Filter &amp; Sort</Text>

          <TouchableOpacity
            onPress={() => setOpenNowOnly(o => !o)}
            activeOpacity={0.75}
            style={[styles.filterToggleRow, { borderColor: openNowOnly ? T.primary : T.border, backgroundColor: openNowOnly ? T.primaryTint : T.surface2 }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.filterToggleLabel, { color: T.text }]}>Open now</Text>
              <Text style={[styles.filterToggleSub, { color: T.textSec }]}>Only show vendors accepting orders right now</Text>
            </View>
            <View style={[styles.checkbox, { borderColor: openNowOnly ? T.primary : T.border, backgroundColor: openNowOnly ? T.primary : 'transparent' }]}>
              {openNowOnly && <Ionicons name="checkmark" size={14} color="#fff" />}
            </View>
          </TouchableOpacity>

          <Text style={[styles.filterSectionLabel, { color: T.textSec }]}>Sort by</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            {SORT_OPTIONS.map(opt => {
              const active = sortBy === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => setSortBy(opt.id)}
                  activeOpacity={0.75}
                  style={[styles.sortChip, { backgroundColor: active ? T.primary : T.surface2, borderColor: active ? T.primary : T.border }]}
                >
                  <Text style={[styles.sortChipText, { color: active ? '#fff' : T.text }]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            <TouchableOpacity
              onPress={() => { setOpenNowOnly(false); setSortBy('default'); }}
              style={[styles.filterResetBtn, { borderColor: T.border }]}
              activeOpacity={0.75}
            >
              <Text style={[styles.filterResetText, { color: T.text }]}>Reset</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setFilterModal(false)}
              style={[styles.filterApplyBtn, { backgroundColor: T.primary }]}
              activeOpacity={0.85}
            >
              <Text style={styles.filterApplyText}>Show results</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll:            { padding: 20, paddingBottom: 100 },
  header:            { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 },
  locationLabel:     { fontSize: 12, fontWeight: '500' },
  locationCity:      { fontSize: 16, fontWeight: '700', marginTop: 1, maxWidth: 220 },
  addrSubLabel:      { fontSize: 11, maxWidth: 200 },
  cartBtn:           { width: 40, height: 40, borderRadius: 4, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  cartBadge:         { position: 'absolute', top: -4, right: -4, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  cartBadgeText:     { fontSize: 10, fontWeight: '700', color: '#fff' },
  searchRow:         { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  searchBar:         { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 4, padding: 12 },
  filterBtn:         { width: 46, height: 46, borderRadius: 4, borderWidth: 1, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  filterDot:         { position: 'absolute', top: 7, right: 7, width: 8, height: 8, borderRadius: 4, borderWidth: 1.5 },
  searchPlaceholder: { fontSize: 14 },
  promoBanner:       { borderRadius: 4, height: 180, padding: 20, justifyContent: 'center' },
  promoTag:          { fontSize: 11, fontWeight: '700', color: 'rgba(255,255,255,0.7)', letterSpacing: 1, marginBottom: 4 },
  promoHeadline:     { fontSize: 22, fontWeight: '800', color: '#fff', lineHeight: 28 },
  promoCode:         { position: 'absolute', bottom: 16, right: 16, borderRadius: 4, padding: 6 },
  promoCodeText:     { fontSize: 12, fontWeight: '700', color: '#fff' },
  promoDots:         { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, marginBottom: 20 },
  promoDot:          { height: 6, borderRadius: 3 },
  sectionTitle:      { fontSize: 17, fontWeight: '700', marginBottom: 12 },
  categories:        { marginBottom: 20 },
  catChip:           { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, marginRight: 8 },
  catIcon:           { fontSize: 15 },
  catLabel:          { fontSize: 13, fontWeight: '600' },
  emptyState:        { alignItems: 'center', paddingVertical: 40, borderRadius: 4, borderWidth: 1, marginBottom: 14 },
  emptyText:         { fontSize: 14, textAlign: 'center', paddingHorizontal: 16 },
  vendorGrid:        { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  vendorCard:        { width: '48%', borderRadius: 4, overflow: 'hidden', borderWidth: 1, marginBottom: 12 },
  vendorImage:       { width: '100%', height: 110 },
  vendorTag:         { position: 'absolute', top: 8, left: 8, borderRadius: 4, paddingVertical: 3, paddingHorizontal: 8 },
  vendorTagText:     { fontSize: 10, fontWeight: '700', color: '#fff' },
  closedOverlay:     { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  closedText:        { fontSize: 13, fontWeight: '700', color: '#fff' },
  arrowBtn:          { marginLeft: 'auto', width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  vendorInfo:        { padding: 10 },
  vendorLogo:        { width: 32, height: 32, borderRadius: 4, borderWidth: 1, flexShrink: 0 },
  vendorName:        { fontSize: 13, fontWeight: '700', flexShrink: 1 },
  vendorCat:         { fontSize: 11, marginTop: 2 },
  vendorMeta:        { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  metaText:          { fontSize: 11, fontWeight: '600' },
  metaDot:           { width: 3, height: 3, borderRadius: 2 },
  // Modals
  modalBackdrop:     { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  modalSheet:        { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 36, gap: 10 },
  modalHandle:       { width: 40, height: 4, borderRadius: 2, backgroundColor: '#ccc', alignSelf: 'center', marginBottom: 8 },
  modalTitle:        { fontSize: 17, fontWeight: '700', marginBottom: 4 },
  addrRow:           { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 4, borderWidth: 1.5 },
  addrIconWrap:      { width: 36, height: 36, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  addrLabel:         { fontSize: 14, fontWeight: '700' },
  addrText:          { fontSize: 12, marginTop: 2 },
  manageBtn:         { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: 4, borderWidth: 1.5, borderStyle: 'dashed', marginTop: 4 },
  manageBtnText:     { fontSize: 14, fontWeight: '600' },
  cityRow:           { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 4, borderWidth: 1.5, marginBottom: 8 },
  cityIconWrap:      { width: 36, height: 36, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  cityName:          { fontSize: 15, fontWeight: '700' },
  cityState:         { fontSize: 12, marginTop: 2 },
  browseCard:        { flexDirection: 'row', borderRadius: 4, overflow: 'hidden', borderWidth: 1, marginBottom: 12 },
  browseImg:         { width: 100, height: 100 },
  filterToggleRow:   { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 4, borderWidth: 1.5, marginBottom: 18 },
  filterToggleLabel: { fontSize: 14, fontWeight: '700' },
  filterToggleSub:   { fontSize: 11.5, marginTop: 2 },
  checkbox:          { width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  filterSectionLabel:{ fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 10 },
  sortChip:          { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1 },
  sortChipText:      { fontSize: 13, fontWeight: '600' },
  filterResetBtn:    { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 4, borderWidth: 1.5 },
  filterResetText:   { fontSize: 14, fontWeight: '700' },
  filterApplyBtn:    { flex: 2, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 4 },
  filterApplyText:   { fontSize: 14, fontWeight: '700', color: '#fff' },
});
