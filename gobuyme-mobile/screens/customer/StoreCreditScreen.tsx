import React, { useCallback, useEffect, useState } from 'react';
import {
	View,
	Text,
	StyleSheet,
	ScrollView,
	TouchableOpacity,
	ActivityIndicator,
	RefreshControl,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context/ThemeContext';
import api from '@/services/api';

interface CreditEntry {
	id: string;
	type: 'CREDIT' | 'DEBIT';
	amount: number;
	balanceAfter: number;
	label: string;
	orderId: string | null;
	orderNumber: string | null;
	createdAt: string;
}

interface CreditData {
	balance: number;
	freeDeliveryCredits: number;
	transactions: CreditEntry[];
	nextBefore: string | null;
}

const naira = (n: number) => `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
const when = (iso: string) =>
	new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

// Balance and history of store credit. Credit is spent automatically at checkout,
// so this screen is read-only.
export default function StoreCreditScreen() {
	const { theme: T } = useTheme();
	const insets = useSafeAreaInsets();
	const [data, setData] = useState<CreditData | null>(null);
	const [error, setError] = useState(false);
	const [refreshing, setRefreshing] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);

	const load = useCallback(async () => {
		setError(false);
		try {
			const res = await api.get('/store-credit');
			setData(res.data.data);
		} catch {
			setError(true);
		}
	}, []);

	useEffect(() => { load(); }, [load]);

	const onRefresh = async () => {
		setRefreshing(true);
		await load();
		setRefreshing(false);
	};

	const loadMore = async () => {
		if (!data?.nextBefore || loadingMore) return;
		setLoadingMore(true);
		try {
			const res = await api.get('/store-credit', { params: { before: data.nextBefore } });
			setData({ ...res.data.data, transactions: [...data.transactions, ...res.data.data.transactions] });
		} catch {
			// Keep what is shown; the button stays for another try.
		} finally {
			setLoadingMore(false);
		}
	};

	return (
		<View style={{ flex: 1, backgroundColor: T.bg }}>
			<View style={[styles.header, { borderBottomColor: T.border, paddingTop: insets.top + 16 }]}>
				<TouchableOpacity
					onPress={() => router.back()}
					style={styles.backBtn}
					hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
					accessibilityLabel="Go back"
				>
					<Ionicons name="arrow-back" size={22} color={T.text} />
				</TouchableOpacity>
				<Text style={[styles.title, { color: T.text }]}>Store Credit</Text>
				<View style={{ width: 38 }} />
			</View>

			{!data && !error ? (
				<View style={styles.center}>
					<ActivityIndicator size="large" color={T.primary} />
				</View>
			) : error && !data ? (
				<View style={styles.center}>
					<Text style={{ color: T.textSec, fontSize: 14 }}>We couldn’t load your store credit.</Text>
					<TouchableOpacity onPress={load} style={[styles.retry, { borderColor: T.border }]}>
						<Text style={{ color: T.text, fontWeight: '700' }}>Try again</Text>
					</TouchableOpacity>
				</View>
			) : data ? (
				<ScrollView
					contentContainerStyle={styles.scroll}
					refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.primary} />}
				>
					<View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border }]}>
						<Text style={[styles.small, { color: T.textSec }]}>Available balance</Text>
						<Text style={[styles.balance, { color: T.primary }]}>{naira(data.balance)}</Text>
						<Text style={[styles.body, { color: T.textSec }]}>
							{data.balance > 0
								? 'Applied automatically at checkout on your next order. It can’t be withdrawn or transferred.'
								: 'Refunds for cancelled orders and credit from GoBuyMe appear here and are used automatically at checkout.'}
						</Text>
						{data.freeDeliveryCredits > 0 && (
							<Text style={[styles.body, { color: T.text, fontWeight: '600', marginTop: 10 }]}>
								🚚 You also have {data.freeDeliveryCredits} free deliver{data.freeDeliveryCredits === 1 ? 'y' : 'ies'} from referrals.
							</Text>
						)}
					</View>

					<View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border }]}>
						<Text style={[styles.sectionTitle, { color: T.text }]}>History</Text>
						{data.transactions.length === 0 ? (
							<Text style={[styles.body, { color: T.textSec }]}>No store credit activity yet.</Text>
						) : (
							data.transactions.map((t, i) => (
								<View
									key={t.id}
									style={[styles.row, i > 0 && { borderTopWidth: 1, borderTopColor: T.border }]}
								>
									<View style={{ flex: 1 }}>
										<Text style={[styles.rowLabel, { color: T.text }]}>{t.label}</Text>
										<View style={styles.rowMeta}>
											<Text style={[styles.small, { color: T.textSec }]}>{when(t.createdAt)}</Text>
											{t.orderNumber ? (
												<Text style={[styles.small, { color: T.textSec }]}> · Order #{t.orderNumber}</Text>
											) : null}
										</View>
									</View>
									<View style={{ alignItems: 'flex-end' }}>
										<Text style={[styles.amount, { color: t.type === 'CREDIT' ? T.success : T.text }]}>
											{t.type === 'CREDIT' ? '+' : '−'}{naira(t.amount)}
										</Text>
										<Text style={[styles.tiny, { color: T.textSec }]}>Balance {naira(t.balanceAfter)}</Text>
									</View>
								</View>
							))
						)}
						{data.nextBefore ? (
							<TouchableOpacity onPress={loadMore} style={[styles.retry, { borderColor: T.border, alignSelf: 'stretch' }]}>
								{loadingMore
									? <ActivityIndicator color={T.primary} />
									: <Text style={{ color: T.text, fontWeight: '700', textAlign: 'center' }}>Show older</Text>}
							</TouchableOpacity>
						) : null}
					</View>
				</ScrollView>
			) : null}
		</View>
	);
}

const styles = StyleSheet.create({
	header: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
		paddingBottom: 16,
		paddingHorizontal: 20,
		borderBottomWidth: 1,
	},
	backBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
	title: { fontSize: 17, fontFamily: 'PlusJakartaSans_700Bold' },
	center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
	retry: { borderWidth: 1, borderRadius: 4, paddingVertical: 10, paddingHorizontal: 18, marginTop: 8 },
	scroll: { padding: 20, gap: 16, paddingBottom: 40 },
	card: { borderRadius: 4, borderWidth: 1, padding: 16 },
	small: { fontSize: 13, fontFamily: 'PlusJakartaSans_500Medium' },
	tiny: { fontSize: 11, fontFamily: 'PlusJakartaSans_500Medium', marginTop: 2 },
	balance: { fontSize: 32, fontFamily: 'PlusJakartaSans_800ExtraBold', marginTop: 4 },
	body: { fontSize: 13, lineHeight: 19, marginTop: 8, fontFamily: 'PlusJakartaSans_400Regular' },
	sectionTitle: { fontSize: 15, fontFamily: 'PlusJakartaSans_800ExtraBold', marginBottom: 4 },
	row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
	rowMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 2, flexWrap: 'wrap' },
	rowLabel: { fontSize: 14, fontFamily: 'PlusJakartaSans_600SemiBold' },
	amount: { fontSize: 14, fontFamily: 'PlusJakartaSans_800ExtraBold' },
});
