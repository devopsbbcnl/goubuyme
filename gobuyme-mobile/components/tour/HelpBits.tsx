/**
 * Small pieces of built-in help for screens with a tour:
 * - <ScreenHelpButton tourId> runs the screen's tour again from its header ("?").
 * - <HelpNote> is a short "what this is for" box placed next to a feature.
 */
import React from 'react';
import { StyleProp, StyleSheet, Text, TouchableOpacity, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context/ThemeContext';
import { useTour } from './TourProvider';
import { TourId } from './tours';

export function ScreenHelpButton({ tourId, color }: { tourId: TourId; color?: string }) {
  const { theme: T } = useTheme();
  const { runNow } = useTour();
  return (
    <TouchableOpacity
      onPress={() => runNow(tourId)}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityLabel="How this screen works"
      style={styles.helpBtn}
    >
      <Ionicons name="help-circle-outline" size={22} color={color ?? T.textSec} />
    </TouchableOpacity>
  );
}

export function HelpNote({ title, children, icon = 'information-circle-outline', style }: {
  title?: string;
  children: React.ReactNode;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme: T } = useTheme();
  return (
    <View style={[styles.note, { backgroundColor: T.surface, borderColor: T.border }, style]}>
      <Ionicons name={icon} size={16} color={T.primary} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        {title ? <Text style={[styles.noteTitle, { color: T.text }]}>{title}</Text> : null}
        <Text style={[styles.noteBody, { color: T.textSec }]}>{children}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  helpBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  note: { flexDirection: 'row', gap: 8, borderWidth: 1, borderRadius: 4, padding: 10 },
  noteTitle: { fontSize: 13, fontWeight: '700', marginBottom: 2 },
  noteBody: { fontSize: 12, lineHeight: 17 },
});
