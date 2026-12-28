import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context/ThemeContext';
import api from '@/services/api';
import { ArticleBody, ArticleCard, ArticleList } from './articles';

interface Loaded { article: ArticleCard & { body: string }; related: ArticleCard[] }

export default function HelpArticleScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { theme: T } = useTheme();
  const insets = useSafeAreaInsets();
  // Kept with the slug it belongs to, so the previous article never shows under a new one.
  const [loaded, setLoaded] = useState<{ slug: string; data: Loaded | null } | null>(null);
  const [voted, setVoted] = useState<string | null>(null);
  const data = loaded?.slug === slug ? loaded.data : null;
  const failed = loaded?.slug === slug && !loaded.data;

  useEffect(() => {
    let alive = true;
    api.get(`/help/${slug}`)
      .then((r) => { if (alive) setLoaded({ slug, data: r.data.data }); })
      .catch(() => { if (alive) setLoaded({ slug, data: null }); });
    return () => { alive = false; };
  }, [slug]);

  const vote = (helpful: boolean) => {
    setVoted(slug);
    api.post(`/help/${slug}/feedback`, { helpful }).catch(() => setVoted(null));
  };

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <View style={[styles.header, { borderBottomColor: T.border, paddingTop: insets.top + 16 }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: T.text }]}>Help</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32, gap: 16 }}>
        {failed ? (
          <Text style={{ color: T.textSec, fontSize: 13 }}>This article could not be loaded. Go back and try again.</Text>
        ) : !data ? (
          <ActivityIndicator color={T.primary} style={{ marginVertical: 24 }} />
        ) : (
          <>
            <Text style={{ color: T.text, fontSize: 20, fontWeight: '800' }}>{data.article.title}</Text>
            <ArticleBody body={data.article.body} />

            {voted === slug ? (
              <Text style={{ color: T.textSec, fontSize: 13 }}>Thank you for telling us.</Text>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={{ color: T.text, fontSize: 13, fontWeight: '700' }}>Was this helpful?</Text>
                {[true, false].map((yes) => (
                  <TouchableOpacity key={String(yes)} onPress={() => vote(yes)} accessibilityRole="button" style={[styles.vote, { borderColor: T.border }]}>
                    <Text style={{ color: T.text, fontSize: 13, fontWeight: '700' }}>{yes ? 'Yes' : 'No'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <TouchableOpacity onPress={() => router.push('/help/new')} accessibilityRole="button">
              <Text style={{ color: T.primary, fontSize: 13, fontWeight: '700' }}>Still stuck? Contact support</Text>
            </TouchableOpacity>

            {data.related.length > 0 && <ArticleList articles={data.related} />}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingBottom: 16, borderBottomWidth: 1 },
  title: { fontSize: 18, fontWeight: '800' },
  vote: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 16, paddingVertical: 8 },
});
