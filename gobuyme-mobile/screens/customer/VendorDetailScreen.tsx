import { PositionedImage } from '@/components/ui/PositionedImage';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  TouchableOpacity, Image, ActivityIndicator,
  Alert,
} from 'react-native';
import { useTheme } from '@/context/ThemeContext';
import { dishId, useCart } from '@/context/CartContext';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { shadows } from '@/theme';
import api from '@/services/api';
import { track } from '@/services/analytics';
import { PhoneVerifiedBadge } from '@/components/ui/PhoneVerifiedBadge';
import { TourTarget, useAutoTour } from '@/components/tour/TourTarget';
import { DEFAULT_TERMINOLOGY, VendorTerminology } from '@/utils/vendorTerminology';

type VerificationBadge = 'UNVERIFIED' | 'ID_VERIFIED' | 'BUSINESS_VERIFIED' | 'PREMIUM_VERIFIED';

interface VendorDetail {
  id: string;
  businessName: string;
  description: string | null;
  category: string;
  logo: string | null;
  coverImage: string | null;
  coverPosition?: string | null;
  isOpen: boolean;
  rating: number;
  totalRatings: number;
  city: string;
  state: string;
  openingTime: string | null;
  closingTime: string | null;
  avgDeliveryTime: number | null;
  verificationBadge: VerificationBadge;
  phoneVerified?: boolean;
  terminology?: VendorTerminology;
  /** Other locations of the same business, each its own store with its own menu and hours. */
  otherLocations?: { id: string; businessName: string; branchLabel: string | null; address: string; city: string; isOpen: boolean; parentVendorId: string | null }[];
}

const BADGE_META: Record<string, { label: string; color: string; icon: string }> = {
  ID_VERIFIED:       { label: 'ID Verified',       color: '#1A9E5F', icon: 'shield-checkmark' },
  BUSINESS_VERIFIED: { label: 'Business Verified', color: '#1A7FBF', icon: 'business' },
  PREMIUM_VERIFIED:  { label: 'Premium Verified',  color: '#C49A00', icon: 'star' },
};

interface DrinkOption {
  id: string;
  name: string;
  price: number;
}

interface OptionItem {
  id: string;
  name: string;
  extraPrice: number;
  isAvailable: boolean;
}

interface OptionGroup {
  id: string;
  name: string;
  required: boolean;
  items: OptionItem[];
}

interface MenuItem {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image: string | null;
  imagePosition?: string | null;
  category: string | null;
  isFeatured: boolean;
  stockQuantity?: number;
  drinkOptions: DrinkOption[];
  optionGroups: OptionGroup[];
}

export default function VendorDetailScreen() {
  const { theme: T } = useTheme();
  const { addItem, getItems, getCount } = useCart();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState<'menu' | 'info'>('menu');
  const [vendor, setVendor] = useState<VendorDetail | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isFavorite, setIsFavorite] = useState(false);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const terms: VendorTerminology = vendor?.terminology ?? DEFAULT_TERMINOLOGY;

  const fetchData = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(false);
    try {
      const [vendorRes, menuRes] = await Promise.all([
        api.get(`/vendors/${id}`),
        api.get(`/vendors/${id}/menu`),
      ]);
      setVendor(vendorRes.data.data);
      setMenuItems(menuRes.data.data ?? []);
      track('vendor_viewed', {
        vendorId: vendorRes.data.data?.id ?? id,
        category: vendorRes.data.data?.category ?? null,
        isOpen: !!vendorRes.data.data?.isOpen,
        menuItemCount: (menuRes.data.data ?? []).length,
      });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const fetchFavoriteState = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get('/favorites');
      const favorites: Array<{ id: string }> = res.data.data ?? [];
      setIsFavorite(favorites.some(f => f.id === id));
    } catch {
      setIsFavorite(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      fetchFavoriteState();
    }, [fetchFavoriteState]),
  );

  const toggleFavorite = useCallback(async () => {
    if (!id || favoriteSaving) return;
    const next = !isFavorite;
    setFavoriteSaving(true);
    setIsFavorite(next);
    try {
      if (next) {
        await api.post(`/favorites/${id}`);
      } else {
        await api.delete(`/favorites/${id}`);
      }
    } catch (err: any) {
      setIsFavorite(!next);
      Alert.alert(
        'Favorites unavailable',
        err?.response?.data?.message ?? 'Could not update this restaurant. Please try again.',
      );
    } finally {
      setFavoriteSaving(false);
    }
  }, [favoriteSaving, id, isFavorite]);

  const vendorItems = id ? getItems(id) : [];
  const vendorCount = id ? getCount(id) : 0;
  const getQty = (itemId: string) =>
    vendorItems.filter(i => dishId(i) === itemId).reduce((sum, i) => sum + i.qty, 0);

  function formatHours(open: string | null, close: string | null): string {
    if (open && close) return `${open} – ${close}`;
    if (open) return `Opens at ${open}`;
    return 'Hours not listed';
  }

  useAutoTour('customer.store', !loading && !error);

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: T.bg }}>
        <TouchableOpacity onPress={() => router.back()} style={[styles.backBtnStandalone, { backgroundColor: T.surface }]}>
          <Ionicons name="chevron-back" size={20} color={T.text} />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" color={T.primary} />
        </View>
      </View>
    );
  }

  if (error || !vendor) {
    return (
      <View style={{ flex: 1, backgroundColor: T.bg }}>
        <TouchableOpacity onPress={() => router.back()} style={[styles.backBtnStandalone, { backgroundColor: T.surface }]}>
          <Ionicons name="chevron-back" size={20} color={T.text} />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          <Text style={{ fontSize: 40, marginBottom: 12 }}>😕</Text>
          <Text style={{ fontSize: 16, fontWeight: '700', color: T.text, marginBottom: 8 }}>Could not load restaurant</Text>
          <Text style={{ fontSize: 13, color: T.textSec, textAlign: 'center', marginBottom: 24 }}>
            Check your connection and try again.
          </Text>
          <TouchableOpacity
            onPress={fetchData}
            style={[styles.retryBtn, { backgroundColor: T.primary, ...shadows.primaryGlow(T.primary) }]}
          >
            <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff' }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const deliveryLabel = vendor.avgDeliveryTime
    ? `${vendor.avgDeliveryTime}–${vendor.avgDeliveryTime + 10} min`
    : 'Varies';

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
        {/* Cover image */}
        <View style={{ position: 'relative', height: 220 }}>
          {vendor.coverImage ? (
            <PositionedImage uri={vendor.coverImage} position={vendor.coverPosition} style={styles.cover} />
          ) : (
            <View style={[styles.cover, { backgroundColor: T.surface2, alignItems: 'center', justifyContent: 'center' }]}>
              <Text style={{ fontSize: 60 }}>🍽️</Text>
            </View>
          )}
          <View style={styles.coverGrad} />
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={20} color="#fff" />
          </TouchableOpacity>
          <TourTarget id="store.favorite" style={styles.heartBtn}>
          <TouchableOpacity
            onPress={toggleFavorite}
            disabled={favoriteSaving}
            style={[
              styles.heartBtnInner,
              isFavorite && { backgroundColor: T.primary },
              favoriteSaving && { opacity: 0.7 },
            ]}
            accessibilityRole="button"
            accessibilityLabel={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          >
            <Ionicons name={isFavorite ? 'heart' : 'heart-outline'} size={18} color="#fff" />
          </TouchableOpacity>
          </TourTarget>
        </View>

        {/* Store info */}
        <TourTarget id="store.info">
        <View style={[styles.infoBlock, { paddingTop: 16 }]}>
          <View style={styles.infoRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.vendorName, { color: T.text }]}>{vendor.businessName}</Text>
              <Text style={[styles.vendorCat, { color: T.textSec }]}>{vendor.category}</Text>
              {vendor.verificationBadge && vendor.verificationBadge !== 'UNVERIFIED' && (() => {
                const m = BADGE_META[vendor.verificationBadge];
                if (!m) return null;
                return (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: m.color + '18', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
                      <Ionicons name={m.icon as any} size={12} color={m.color} />
                      <Text style={{ fontSize: 11, fontWeight: '700', color: m.color, fontFamily: 'PlusJakartaSans_700Bold' }}>{m.label}</Text>
                    </View>
                  </View>
                );
              })()}
              {vendor.phoneVerified && (
                <View style={{ marginTop: 4 }}>
                  <PhoneVerifiedBadge />
                </View>
              )}
            </View>
            <View style={[styles.openBadge, { backgroundColor: vendor.isOpen ? 'rgba(26,158,95,0.15)' : 'rgba(226,59,59,0.15)' }]}>
              <Text style={[styles.openText, { color: vendor.isOpen ? T.success : T.error }]}>
                {vendor.isOpen ? '● Open' : '● Closed'}
              </Text>
            </View>
          </View>

          <View style={styles.metaRow}>
            <View style={styles.metaItem}>
              <Ionicons name="star" size={14} color={T.star} />
              <Text style={[styles.metaVal, { color: T.text }]}>
                {vendor.rating.toFixed(1)} ({vendor.totalRatings})
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Ionicons name="flash-outline" size={14} color={T.textSec} />
              <Text style={[styles.metaValSec, { color: T.textSec }]}>{deliveryLabel}</Text>
            </View>
          </View>
        </View>
        </TourTarget>

        {/* Other locations of this business: each is a separate store, so switching changes the menu */}
        {!!vendor.otherLocations?.length && (
          <View style={{ paddingHorizontal: 20, marginBottom: 12 }}>
            <Text style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', color: T.textSec, marginBottom: 8, fontFamily: 'PlusJakartaSans_700Bold' }}>
              Other locations
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {vendor.otherLocations.map(l => (
                <TouchableOpacity
                  key={l.id}
                  activeOpacity={0.8}
                  onPress={() => router.push({ pathname: '/vendor/[id]', params: { id: l.id } })}
                  style={{ borderWidth: 1, borderColor: T.border, backgroundColor: T.surface, borderRadius: 4, paddingVertical: 10, paddingHorizontal: 12, maxWidth: 220 }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '700', color: T.text, fontFamily: 'PlusJakartaSans_700Bold' }} numberOfLines={1}>
                    {l.branchLabel ?? l.businessName}
                  </Text>
                  <Text style={{ fontSize: 11, color: T.textSec, fontFamily: 'PlusJakartaSans_400Regular' }} numberOfLines={1}>
                    {l.address} · {l.isOpen ? 'Open' : 'Closed'}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Tabs */}
        <View style={[styles.tabRow, { borderBottomColor: T.border }]}>
          {(['menu', 'info'] as const).map(tab => (
            <TouchableOpacity
              key={tab}
              onPress={() => setActiveTab(tab)}
              style={[
                styles.tabBtn,
                activeTab === tab && { backgroundColor: T.primaryTint },
              ]}
            >
              <Text style={[styles.tabLabel, { color: activeTab === tab ? T.primary : T.textSec }]}>
                {tab === 'menu' ? terms.customerSection : 'Info'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Menu items */}
        {activeTab === 'menu' && (
          <View style={{ padding: 20, gap: 12 }}>
            {menuItems.length === 0 ? (
              <View style={[styles.emptyMenu, { backgroundColor: T.surface, borderColor: T.border }]}>
                <Text style={{ fontSize: 32, marginBottom: 8 }}>🍽️</Text>
                <Text style={[{ fontSize: 14, color: T.textSec }]}>{`No ${terms.itemPlural.toLowerCase()} available`}</Text>
              </View>
            ) : (
              menuItems.map((item, idx) => {
                const qty = getQty(item.id);
                const hasExtras = (item.drinkOptions?.length ?? 0) > 0 || (item.optionGroups?.length ?? 0) > 0;
                return (
                  <TourTarget key={item.id} id={idx === 0 ? 'store.firstItem' : `store.item.${item.id}`}>
                  <View
                    style={[styles.menuItem, { backgroundColor: T.surface, borderColor: T.border, opacity: vendor.isOpen ? 1 : 0.5 }]}
                  >
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={() => router.push({
                        pathname: '/menu-item',
                        params: {
                          id: item.id,
                          vendorId: id,
                          name: item.name,
                          description: item.description ?? '',
                          price: String(item.price),
                          image: item.image ?? '',
                          imagePosition: item.imagePosition ?? '',
                          category: item.category ?? '',
                          isFeatured: item.isFeatured ? '1' : '0',
                          stockQuantity: String(item.stockQuantity ?? 0),
                          drinkOptions: JSON.stringify(item.drinkOptions ?? []),
                          optionGroups: JSON.stringify(item.optionGroups ?? []),
                          vendorOpen: vendor.isOpen ? '1' : '0',
                        },
                      })}
                      style={{ flexDirection: 'row', flex: 1 }}
                      disabled={!vendor.isOpen}
                    >
                      {item.image ? (
                        <PositionedImage uri={item.image} position={item.imagePosition} style={styles.menuImg} />
                      ) : (
                        <View style={[styles.menuImg, { backgroundColor: T.surface2, alignItems: 'center', justifyContent: 'center' }]}>
                          <Ionicons name="restaurant-outline" size={28} color={T.textMuted} />
                        </View>
                      )}
                      <View style={{ flex: 1, padding: 12 }}>
                        <Text style={[styles.menuName, { color: T.text }]}>{item.name}</Text>
                        {item.description ? (
                          <Text style={[styles.menuDesc, { color: T.textSec }]} numberOfLines={2}>
                            {item.description}
                          </Text>
                        ) : null}
                        <Text style={[styles.menuPrice, { color: T.primary }]}>₦{item.price.toLocaleString()}</Text>
                        {hasExtras && qty > 0 ? (
                          <Text style={[styles.menuDesc, { color: T.primary }]}>{qty} in cart</Text>
                        ) : null}
                        {hasExtras ? (
                          <View style={[styles.extrasTag, { backgroundColor: T.primaryTint }]}>
                            <Text style={[styles.extrasTagText, { color: T.primary }]}>Drinks & choices</Text>
                          </View>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                    <View style={{ paddingRight: 12, justifyContent: 'center' }}>
                      {/* Dishes with extras always open the item screen: each serving can differ. */}
                      {qty === 0 || hasExtras ? (
                        <TouchableOpacity
                          onPress={() => {
                            const hasOptions = (item.drinkOptions && item.drinkOptions.length > 0) || (item.optionGroups && item.optionGroups.length > 0);
                            if (hasOptions) {
                              router.push({
                                pathname: '/menu-item',
                                params: {
                                  id: item.id,
                                  vendorId: id,
                                  vendorName: vendor.businessName,
                                  vendorImage: vendor.logo ?? vendor.coverImage ?? '',
                                  name: item.name,
                                  description: item.description ?? '',
                                  price: String(item.price),
                                  image: item.image ?? '',
                                  imagePosition: item.imagePosition ?? '',
                                  category: item.category ?? '',
                                  isFeatured: item.isFeatured ? '1' : '0',
                                  stockQuantity: String(item.stockQuantity ?? 0),
                                  drinkOptions: JSON.stringify(item.drinkOptions ?? []),
                                  optionGroups: JSON.stringify(item.optionGroups ?? []),
                                  vendorOpen: vendor.isOpen ? '1' : '0',
                                },
                              });
                            } else {
                              addItem({ id: item.id, name: item.name, price: item.price, img: item.image ?? '' }, 1, { id: id!, name: vendor.businessName, image: vendor.logo ?? vendor.coverImage ?? undefined });
                            }
                          }}
                          style={[styles.addBtn, { backgroundColor: vendor.isOpen ? T.primary : T.surface3 }]}
                          disabled={!vendor.isOpen}
                        >
                          <Ionicons name="add" size={16} color={vendor.isOpen ? '#fff' : T.textMuted} />
                        </TouchableOpacity>
                      ) : (
                        <View style={styles.stepper}>
                          <TouchableOpacity
                            onPress={() => addItem({ id: item.id, name: item.name, price: item.price, img: item.image ?? '' }, -1, { id: id!, name: vendor.businessName, image: vendor.logo ?? vendor.coverImage ?? undefined })}
                            style={[styles.stepBtn, { backgroundColor: vendor.isOpen ? T.surface3 : T.surface2 }]}
                            disabled={!vendor.isOpen}
                          >
                            <Ionicons name="remove" size={12} color={vendor.isOpen ? T.text : T.textMuted} />
                          </TouchableOpacity>
                          <Text style={[styles.stepQty, { color: T.text }]}>{qty}</Text>
                          <TouchableOpacity
                            onPress={() => addItem({ id: item.id, name: item.name, price: item.price, img: item.image ?? '' }, 1, { id: id!, name: vendor.businessName, image: vendor.logo ?? vendor.coverImage ?? undefined })}
                            style={[styles.stepBtn, { backgroundColor: vendor.isOpen ? T.primary : T.surface3 }]}
                            disabled={!vendor.isOpen}
                          >
                            <Ionicons name="add" size={12} color={vendor.isOpen ? '#fff' : T.textMuted} />
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  </View>
                  </TourTarget>
                );

              })
            )}
          </View>
        )}

        {/* Info tab */}
        {activeTab === 'info' && (
          <View style={{ padding: 20, gap: 14 }}>
            {vendor.description ? (
              <View style={[styles.infoRow2, { borderBottomColor: T.border }]}>
                <Text style={[styles.infoLabel, { color: T.textSec }]}>About</Text>
                <Text style={[styles.infoValue, { color: T.text }]}>{vendor.description}</Text>
              </View>
            ) : null}
            {[
              { label: 'Location', value: `${vendor.city}, ${vendor.state}` },
              { label: 'Hours', value: formatHours(vendor.openingTime, vendor.closingTime) },
              { label: 'Avg Delivery', value: vendor.avgDeliveryTime ? `${vendor.avgDeliveryTime} min` : 'Varies' },
            ].map(row => (
              <View key={row.label} style={[styles.infoRow2, { borderBottomColor: T.border }]}>
                <Text style={[styles.infoLabel, { color: T.textSec }]}>{row.label}</Text>
                <Text style={[styles.infoValue, { color: T.text }]}>{row.value}</Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Cart CTA */}
      {vendorCount > 0 && (
        <View style={[styles.cartBar, { backgroundColor: T.surface, borderTopColor: T.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cartBarItems, { color: T.textSec }]}>{vendorCount} item{vendorCount > 1 ? 's' : ''} in cart</Text>
          </View>
          <TouchableOpacity
            onPress={() => router.push({ pathname: '/cart/[vendorId]', params: { vendorId: id! } })}
            style={[styles.cartBarBtn, { backgroundColor: T.primary, ...shadows.primaryGlow(T.primary) }]}
          >
            <Text style={styles.cartBarBtnText}>View Cart</Text>
            <Ionicons name="bag-outline" size={16} color="#fff" />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cover:              { width: '100%', height: 220 },
  coverGrad:          { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.25)' },
  backBtn:            { position: 'absolute', top: 48, left: 16, width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  backBtnStandalone:  { position: 'absolute', top: 56, left: 16, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', zIndex: 10 },
  heartBtn:           { position: 'absolute', top: 48, right: 16, width: 36, height: 36 },
  heartBtnInner:      { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  infoBlock:          { paddingHorizontal: 20 },
  infoRow:            { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  vendorName:         { fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  vendorCat:          { fontSize: 13, marginTop: 2 },
  openBadge:          { borderRadius: 4, paddingVertical: 4, paddingHorizontal: 10 },
  openText:           { fontSize: 12, fontWeight: '700' },
  metaRow:            { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 12 },
  metaItem:           { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaVal:            { fontSize: 12, fontWeight: '600' },
  metaValSec:         { fontSize: 12 },
  tabRow:             { flexDirection: 'row', paddingHorizontal: 20, paddingTop: 16, borderBottomWidth: 1, gap: 8, marginTop: 8 },
  tabBtn:             { paddingVertical: 8, paddingHorizontal: 20, borderRadius: 4 },
  tabLabel:           { fontSize: 14, fontWeight: '700' },
  emptyMenu:          { alignItems: 'center', paddingVertical: 40, borderRadius: 4, borderWidth: 1 },
  menuItem:           { flexDirection: 'row', borderRadius: 4, overflow: 'hidden', borderWidth: 1 },
  menuImg:            { width: 90, height: 90 },
  menuName:           { fontSize: 14, fontWeight: '700' },
  menuDesc:           { fontSize: 11, marginTop: 2, lineHeight: 16 },
  menuPrice:          { fontSize: 16, fontWeight: '800', marginTop: 6 },
  extrasTag:          { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, marginTop: 6 },
  extrasTagText:      { fontSize: 10, fontWeight: '700' },
  addBtn:             { width: 32, height: 32, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  stepper:            { alignItems: 'center', gap: 8 },
  stepBtn:            { width: 28, height: 28, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  stepQty:            { fontSize: 14, fontWeight: '700' },
  infoRow2:           { paddingBottom: 14, borderBottomWidth: 1 },
  infoLabel:          { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  infoValue:          { fontSize: 14, fontWeight: '500' },
  retryBtn:           { paddingVertical: 14, paddingHorizontal: 32, borderRadius: 4 },
  cartBar:            { flexDirection: 'row', alignItems: 'center', padding: 16, paddingBottom: 32, borderTopWidth: 1 },
  cartBarItems:       { fontSize: 13 },
  cartBarBtn:         { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 20, borderRadius: 4 },
  cartBarBtnText:     { fontSize: 14, fontWeight: '700', color: '#fff' },
});
