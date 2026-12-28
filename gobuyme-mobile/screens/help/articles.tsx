/** Shared pieces of the help centre: who is reading, article rows and the article body. */
import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context/ThemeContext';
import type { UserRole } from '@/context/AuthContext';

export type Audience = 'CUSTOMER' | 'VENDOR' | 'RIDER' | 'COMPANY';

export const AUDIENCE_FOR_ROLE: Record<Exclude<UserRole, null>, Audience> = {
  customer: 'CUSTOMER', vendor: 'VENDOR', rider: 'RIDER', logistics_company: 'COMPANY',
};

export interface ArticleCard { slug: string; title: string; summary: string; category: string }

export function ArticleList({ articles }: { articles: ArticleCard[] }) {
  const { theme: T } = useTheme();
  return (
    <View style={[styles.list, { backgroundColor: T.surface, borderColor: T.border }]}>
      {articles.map((a, i) => (
        <TouchableOpacity
          key={a.slug}
          activeOpacity={0.75}
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/help/article/[slug]', params: { slug: a.slug } } as never)}
          style={[styles.row, i < articles.length - 1 && { borderBottomWidth: 1, borderBottomColor: T.border }]}
        >
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[styles.rowTitle, { color: T.text }]}>{a.title}</Text>
            <Text numberOfLines={2} style={{ color: T.textMuted, fontSize: 12, lineHeight: 17 }}>{a.summary}</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={T.textMuted} />
        </TouchableOpacity>
      ))}
    </View>
  );
}

/**
 * The article format (backend services/help/rules.ts): blank line = paragraph, "## " heading,
 * "- " bullet, "1. " step, **bold**.
 */
export function ArticleBody({ body }: { body: string }) {
  const { theme: T } = useTheme();
  const bold = (text: string) =>
    text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <Text key={i} style={{ fontWeight: '800' }}>{part}</Text> : part));
  const base = { color: T.text, fontSize: 14, lineHeight: 22 };

  return (
    <View style={{ gap: 6 }}>
      {body.split('\n').map((raw, i) => {
        const line = raw.trim();
        if (!line) return <View key={i} style={{ height: 6 }} />;
        if (line.startsWith('## ')) return <Text key={i} style={[base, { fontSize: 16, fontWeight: '800', marginTop: 6 }]}>{line.slice(3)}</Text>;
        const item = /^(?:[-*]|(\d+)\.)\s+(.*)$/.exec(line);
        if (!item) return <Text key={i} style={base}>{bold(line)}</Text>;
        return (
          <View key={i} style={{ flexDirection: 'row', gap: 8, paddingLeft: 4 }}>
            <Text style={[base, { minWidth: 16 }]}>{item[1] ? `${item[1]}.` : '•'}</Text>
            <Text style={[base, { flex: 1 }]}>{bold(item[2])}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { borderWidth: 1, borderRadius: 4, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 13 },
  rowTitle: { fontSize: 14, fontWeight: '700' },
});
