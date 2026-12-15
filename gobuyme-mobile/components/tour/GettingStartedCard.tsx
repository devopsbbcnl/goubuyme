import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '@/services/api';
import { useTheme } from '@/context/ThemeContext';
import { TourTarget } from './TourTarget';

interface ChecklistItem {
  key: string;
  title: string;
  hint: string;
  done: boolean;
  target: string;
}

interface Checklist {
  role: 'VENDOR' | 'RIDER';
  items: ChecklistItem[];
  doneCount: number;
  total: number;
  complete: boolean;
}

/** Where each checklist item leads in this app. Keys come from the backend (ChecklistTarget). */
const ROUTES: Record<string, string | null> = {
  'vendor.profile': '/(vendor)/edit-profile',
  'vendor.menu': '/(vendor)/menu',
  'vendor.hours': '/(vendor)/business-hours',
  'vendor.payout': '/(vendor)/earnings',
  'vendor.identity': '/(vendor)/identity-document',
  'rider.profile': '/(rider)/profile',
  'rider.documents': '/(rider)/document',
  'rider.payout': '/(rider)/earnings',
  'rider.dashboard': null, // the Online button is on the dashboard itself
};

/**
 * The getting-started list on the vendor and rider dashboards. Worked out by the backend from what
 * the account has actually done (GET /tours/checklist), refreshed whenever the dashboard comes back
 * into view, and gone once everything is done.
 */
export function GettingStartedCard({ tourTargetId }: { tourTargetId: string }) {
  const { theme: T } = useTheme();
  const [list, setList] = useState<Checklist | null>(null);

  useFocusEffect(useCallback(() => {
    let alive = true;
    api.get('/tours/checklist')
      .then((res) => { if (alive) setList(res.data?.data?.checklist ?? null); })
      .catch(() => {});
    return () => { alive = false; };
  }, []));

  if (!list || list.complete) return null;
  const pct = Math.round((list.doneCount / list.total) * 100);

  return (
    <TourTarget id={tourTargetId} style={{ marginHorizontal: 20, marginTop: 16 }}>
      <View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border }]}>
        <View style={styles.head}>
          <Text style={[styles.title, { color: T.text }]}>Get started</Text>
          <Text style={[styles.count, { color: T.textSec }]}>{list.doneCount} of {list.total} done</Text>
        </View>
        <View style={[styles.track, { backgroundColor: T.surface3 }]}>
          <View style={[styles.fill, { width: `${pct}%`, backgroundColor: T.primary }]} />
        </View>

        {list.items.map((item) => {
          const route = ROUTES[item.target] ?? null;
          const Row = route && !item.done ? TouchableOpacity : View;
          return (
            <Row
              key={item.key}
              style={[styles.row, { borderTopColor: T.border }]}
              {...(route && !item.done ? { onPress: () => router.push(route as never), activeOpacity: 0.7 } : {})}
            >
              <Ionicons
                name={item.done ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={item.done ? T.success : T.textMuted}
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.itemTitle,
                    { color: item.done ? T.textSec : T.text, textDecorationLine: item.done ? 'line-through' : 'none' },
                  ]}
                >
                  {item.title}
                </Text>
                {!item.done && <Text style={[styles.hint, { color: T.textSec }]}>{item.hint}</Text>}
              </View>
              {route && !item.done && <Ionicons name="chevron-forward" size={16} color={T.textMuted} />}
            </Row>
          );
        })}
      </View>
    </TourTarget>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 4, borderWidth: 1, padding: 16 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 },
  title: { fontSize: 16, fontWeight: '700', fontFamily: 'PlusJakartaSans_700Bold' },
  count: { fontSize: 12, fontWeight: '600', fontFamily: 'PlusJakartaSans_600SemiBold' },
  track: { height: 6, borderRadius: 999, overflow: 'hidden', marginBottom: 8 },
  fill: { height: 6, borderRadius: 999 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
  itemTitle: { fontSize: 14, fontWeight: '600', fontFamily: 'PlusJakartaSans_600SemiBold' },
  hint: { fontSize: 12, marginTop: 2, fontFamily: 'PlusJakartaSans_400Regular' },
});
