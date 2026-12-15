import { Tabs } from 'expo-router';
import { AppState, StatusBar, StyleSheet } from 'react-native';
import { TourTarget } from '@/components/tour/TourTarget';
import { useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '@/services/api';
import { ApprovalBanner } from '@/components/ui/ApprovalBanner';
import { useVendorTerminology } from '@/hooks/useVendorTerminology';
import { useActiveVendorId } from '@/hooks/useVendorLocations';

export default function VendorLayout() {
  const { user, updateApprovalStatus } = useAuth();
  const { theme: T } = useTheme();
  const insets = useSafeAreaInsets();
  const terms = useVendorTerminology();
  const activeLocationId = useActiveVendorId();

  useEffect(() => {
    if (!user) return;

    const refreshApproval = () => {
      api.get('/auth/activation-status')
        .then(res => {
          const { approvalStatus } = res.data.data;
          if (approvalStatus !== user.approvalStatus) updateApprovalStatus(approvalStatus);
        })
        .catch(() => {});
    };

    refreshApproval();

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') refreshApproval();
    });
    return () => sub.remove();
  }, [user?.id]);

  return (
    <>
      <StatusBar translucent backgroundColor="transparent" />
      {user?.approvalStatus !== 'APPROVED' && <ApprovalBanner role="vendor" />}
      <Tabs
        key={activeLocationId ?? 'main'}
        screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: T.primary,
        tabBarInactiveTintColor: T.textMuted,
        tabBarStyle: {
          backgroundColor: T.surface,
          borderTopColor: T.border,
          borderTopWidth: 1,
          paddingBottom: insets.bottom + 12,
          paddingTop: 8,
          height: 56 + insets.bottom + 8,
        },
        // Lets a guided tour point at the tab-bar buttons (TourTarget covers the whole bar).
        tabBarBackground: () => <TourTarget id="vendor.tabs" style={[StyleSheet.absoluteFill, { backgroundColor: T.surface }]} />,
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: '600',
          fontFamily: 'PlusJakartaSans_600SemiBold',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'grid' : 'grid-outline'} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: 'Orders',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'receipt' : 'receipt-outline'} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: terms.section,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'restaurant' : 'restaurant-outline'} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'person' : 'person-outline'} size={22} color={color} />
          ),
        }}
      />
      {/* Hidden from tab bar — navigated to via router.push */}
      <Tabs.Screen name="edit-profile" options={{ href: null }} />
      <Tabs.Screen name="business-hours" options={{ href: null }} />
      <Tabs.Screen name="order-detail" options={{ href: null }} />
      <Tabs.Screen name="earnings" options={{ href: null }} />
      <Tabs.Screen name="notifications" options={{ href: null }} />
      <Tabs.Screen name="notification-settings" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
      <Tabs.Screen name="promotions" options={{ href: null }} />
      <Tabs.Screen name="business-verification" options={{ href: null }} />
      <Tabs.Screen name="identity-document" options={{ href: null }} />
      <Tabs.Screen name="licenses" options={{ href: null }} />
      <Tabs.Screen name="branches" options={{ href: null }} />
      </Tabs>
    </>
  );
}
