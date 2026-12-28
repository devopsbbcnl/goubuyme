/** Search, "Ask" and the article list at the top of the help screen. */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useTheme } from '@/context/ThemeContext';
import type { UserRole } from '@/context/AuthContext';
import api from '@/services/api';
import { errorMessage } from './helpShared';
import { ArticleCard, ArticleList, AUDIENCE_FOR_ROLE } from './articles';

interface AskReply { answered: boolean; answer: string; ai: boolean; articles: ArticleCard[] }

export default function HelpArticles({ role, reloadKey }: { role: UserRole; reloadKey: number }) {
  const { theme: T } = useTheme();
  const audience = AUDIENCE_FOR_ROLE[role ?? 'customer'];
  const [articles, setArticles] = useState<ArticleCard[] | null>(null);
  const [askEnabled, setAskEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<ArticleCard[] | null>(null);
  const [reply, setReply] = useState<AskReply | null>(null);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    api.get('/help', { params: { audience } })
      .then((r) => { if (alive) { setArticles(r.data.data.articles); setAskEnabled(r.data.data.askEnabled); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [audience, reloadKey, retry]);

  // Search as the reader types, once they pause.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) return;
    let alive = true;
    const t = setTimeout(() => {
      api.get('/help', { params: { audience, q } })
        .then((r) => { if (alive) setFound(r.data.data.articles); })
        .catch(() => { if (alive) setFound([]); });
    }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [query, audience]);

  const type = (value: string) => {
    setQuery(value);
    setReply(null);
    setAskError('');
    if (value.trim().length < 3) setFound(null);
  };

  const ask = async () => {
    const question = query.trim();
    if (!askEnabled || question.length < 3 || asking) return;
    setAsking(true);
    setReply(null);
    setAskError('');
    try {
      // The assistant can take longer than the app's usual request timeout.
      const { data } = await api.post('/help/ask', { question, audience }, { timeout: 35000 });
      setReply(data.data);
    } catch (err) {
      setAskError(errorMessage(err));
    } finally {
      setAsking(false);
    }
  };

  const shown = reply?.articles ?? found;
  const groups = Array.from(new Set((articles ?? []).map((a) => a.category)));
  const note = (text: string) => (
    <View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border }]}>
      <Text style={{ color: T.textSec, fontSize: 13 }}>{text}</Text>
    </View>
  );

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={query}
          onChangeText={type}
          onSubmitEditing={ask}
          maxLength={400}
          returnKeyType="search"
          accessibilityLabel="Search help"
          placeholder={askEnabled ? 'Search, or ask a question' : 'Search help'}
          placeholderTextColor={T.textMuted}
          style={[styles.input, { backgroundColor: T.surface, borderColor: T.border, color: T.text }]}
        />
        {askEnabled && (
          <TouchableOpacity
            onPress={ask}
            disabled={asking || query.trim().length < 3}
            accessibilityRole="button"
            style={[styles.askBtn, { backgroundColor: T.primary, opacity: asking || query.trim().length < 3 ? 0.55 : 1 }]}
          >
            {asking ? <ActivityIndicator color="#fff" /> : <Text style={styles.askText}>Ask</Text>}
          </TouchableOpacity>
        )}
      </View>
      {askEnabled && (
        <Text style={{ color: T.textMuted, fontSize: 11 }}>
          Ask sends your question to an AI service. Don&apos;t include passwords, card numbers or other personal details.
        </Text>
      )}
      {!!askError && <Text style={{ color: T.error, fontSize: 13 }}>{askError}</Text>}

      {reply?.ai && (
        <View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border, gap: 8 }]}>
          <Text selectable style={{ color: T.text, fontSize: 14, lineHeight: 21 }}>{reply.answer.replace(/\*\*/g, '')}</Text>
          <Text style={{ color: T.textMuted, fontSize: 11 }}>
            Written by AI from our help articles. It can be wrong. Contact support below if you are still stuck.
          </Text>
        </View>
      )}

      {shown ? (
        shown.length ? <ArticleList articles={shown} /> : note('Nothing matches. Try other words, or contact support.')
      ) : failed ? (
        <TouchableOpacity onPress={() => setRetry((n) => n + 1)}>{note("Couldn't load help articles. Tap to retry.")}</TouchableOpacity>
      ) : !articles ? (
        <ActivityIndicator color={T.primary} style={{ marginVertical: 20 }} />
      ) : (
        groups.map((g) => (
          <View key={g}>
            <Text style={[styles.section, { color: T.textSec }]}>{g.toUpperCase()}</Text>
            <ArticleList articles={articles.filter((a) => a.category === g)} />
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { flex: 1, borderWidth: 1, borderRadius: 4, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14 },
  askBtn: { borderRadius: 4, paddingHorizontal: 18, justifyContent: 'center', alignItems: 'center', minWidth: 68 },
  askText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  card: { borderWidth: 1, borderRadius: 4, padding: 16 },
  section: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, marginBottom: 8 },
});
