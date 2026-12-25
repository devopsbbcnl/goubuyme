import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, Alert } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context/ThemeContext';
import { KeyboardAvoidingWrapper } from '@/components/ui/KeyboardAvoidingWrapper';
import { HelpNote } from '@/components/tour/HelpBits';
import BankAccountForm, { SavedPayoutAccount } from '@/components/payout/BankAccountForm';
import api from '@/services/api';

interface RiderTotal {
	riderId: string;
	riderName: string;
	deliveries: number;
	owed: number;
	paid: number;
	total: number;
}

interface PayoutRow {
	id: string;
	status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
	amount: number;
	deliveries: number;
	createdAt: string;
}

interface Summary {
	days: number;
	owed: number;
	owedDeliveries: number;
	paidInPeriod: number;
	riders: RiderTotal[];
	payouts: PayoutRow[];
}

const STATUS_COLOR: Record<string, string> = {
	COMPLETED: '#1A9E5F',
	PROCESSING: '#1A6EFF',
	PENDING: '#F5A623',
	FAILED: '#E23B3B',
};
const STATUS_LABEL: Record<string, string> = {
	COMPLETED: 'Paid',
	PROCESSING: 'On its way',
	PENDING: 'Waiting',
	FAILED: 'Failed',
};

const money = (n: number) => `₦${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const date = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * A logistics company owns the bank account for its whole fleet. What its riders
 * earn is paid here every evening at 7 PM, and the company pays its riders on its
 * own arrangements. The per-rider totals are there to help it settle with them.
 */
export default function CompanyPayoutsScreen() {
	const { theme: T } = useTheme();
	const insets = useSafeAreaInsets();
	const [account, setAccount] = useState<SavedPayoutAccount | null>(null);
	const [summary, setSummary] = useState<Summary | null>(null);
	const [mfaEnabled, setMfaEnabled] = useState(false);
	const [showForm, setShowForm] = useState(false);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState('');

	const load = useCallback(async () => {
		const [acc, pay, mfa] = await Promise.allSettled([
			api.get('/company/me/payout-account'),
			api.get('/company/me/payouts?days=30'),
			api.get('/auth/mfa/status'),
		]);
		if (acc.status === 'fulfilled') setAccount(acc.value.data.data ?? null);
		if (pay.status === 'fulfilled') { setSummary(pay.value.data.data); setError(''); }
		else setError('Could not load your payouts. Pull down to try again.');
		if (mfa.status === 'fulfilled') setMfaEnabled(!!mfa.value.data.data?.mfaEnabled);
		setLoading(false);
		setRefreshing(false);
	}, []);

	useFocusEffect(useCallback(() => { load(); }, [load]));

	if (loading) {
		return (
			<View style={{ flex: 1, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center' }}>
				<ActivityIndicator color={T.primary} />
			</View>
		);
	}

	return (
		<KeyboardAvoidingWrapper keyboardVerticalOffset={insets.top}>
			<ScrollView
				style={{ flex: 1, backgroundColor: T.bg }}
				contentContainerStyle={[styles.container, { paddingTop: insets.top + 16 }]}
				keyboardShouldPersistTaps="handled"
				refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={T.primary} colors={[T.primary]} />}
			>
				<Text style={[styles.title, { color: T.text }]}>Payouts</Text>
				<Text style={[styles.sub, { color: T.textSec }]}>
					Your riders' earnings are paid into your company's bank account every evening at 7 PM. You pay your riders on your own arrangements.
				</Text>

				{!!error && <Text style={[styles.error, { color: T.error }]}>{error}</Text>}

				{/* Owed now */}
				{summary && (
					<View style={styles.statRow}>
						<View style={[styles.stat, { backgroundColor: T.surface, borderColor: T.border }]}>
							<Text style={[styles.statValue, { color: '#F5A623' }]}>{money(summary.owed)}</Text>
							<Text style={[styles.statLabel, { color: T.textSec }]}>
								Next payout · {summary.owedDeliveries} {summary.owedDeliveries === 1 ? 'delivery' : 'deliveries'}
							</Text>
						</View>
						<View style={[styles.stat, { backgroundColor: T.surface, borderColor: T.border }]}>
							<Text style={[styles.statValue, { color: '#1A9E5F' }]}>{money(summary.paidInPeriod)}</Text>
							<Text style={[styles.statLabel, { color: T.textSec }]}>Paid, last {summary.days} days</Text>
						</View>
					</View>
				)}

				{/* Bank account */}
				<View style={styles.sectionRow}>
					<Text style={[styles.sectionTitle, { color: T.text }]}>Company bank account</Text>
					{account && !showForm && (
						<TouchableOpacity onPress={() => setShowForm(true)}>
							<Text style={{ color: T.primary, fontSize: 13, fontWeight: '700' }}>Change</Text>
						</TouchableOpacity>
					)}
				</View>
				{showForm ? (
					<BankAccountForm
						endpoint="/company/me/payout-account"
						mfaEnabled={mfaEnabled}
						onCancel={() => setShowForm(false)}
						onSaved={(a) => {
							setAccount(a);
							setShowForm(false);
							Alert.alert('Saved', 'Your fleet will be paid into this account from the next payout.');
						}}
					/>
				) : account ? (
					<View style={[styles.card, styles.bankRow, { backgroundColor: T.surface, borderColor: T.border }]}>
						<Ionicons name="card-outline" size={20} color={T.primary} />
						<View style={{ flex: 1 }}>
							<Text style={[styles.bankName, { color: T.text }]}>{account.bankName}</Text>
							<Text style={{ color: T.textSec, fontSize: 12, marginTop: 2 }}>
								{account.accountNumber} · {account.accountName}
							</Text>
						</View>
						<View style={styles.activeBadge}>
							<Text style={styles.activeText}>Active</Text>
						</View>
					</View>
				) : (
					<>
						<TouchableOpacity
							style={[styles.addBtn, { backgroundColor: T.surface, borderColor: T.border }]}
							onPress={() => setShowForm(true)}
						>
							<Ionicons name="add-circle-outline" size={20} color={T.primary} />
							<Text style={{ color: T.primary, fontSize: 14, fontWeight: '700' }}>Add company bank account</Text>
						</TouchableOpacity>
						<HelpNote style={{ marginTop: 10 }} title="Why add an account?">
							Riders in your fleet cannot add their own bank account. Until you add one, their earnings wait here and nothing is lost.
						</HelpNote>
					</>
				)}

				{/* Per rider */}
				{summary && (
					<>
						<Text style={[styles.sectionTitle, { color: T.text, marginTop: 24 }]}>By rider, last {summary.days} days</Text>
						{summary.riders.length === 0 ? (
							<Text style={{ color: T.textMuted, fontSize: 13 }}>No deliveries by your riders in this period.</Text>
						) : (
							<View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border, padding: 0 }]}>
								{summary.riders.map((r, i) => (
									<View key={r.riderId} style={[styles.listRow, i > 0 && { borderTopWidth: 1, borderTopColor: T.border }]}>
										<View style={{ flex: 1 }}>
											<Text style={[styles.rowTitle, { color: T.text }]}>{r.riderName}</Text>
											<Text style={{ color: T.textSec, fontSize: 12, marginTop: 2 }}>
												{r.deliveries} {r.deliveries === 1 ? 'delivery' : 'deliveries'} · {money(r.paid)} paid · {money(r.owed)} waiting
											</Text>
										</View>
										<Text style={[styles.rowAmount, { color: T.text }]}>{money(r.total)}</Text>
									</View>
								))}
							</View>
						)}

						<Text style={[styles.sectionTitle, { color: T.text, marginTop: 24 }]}>Payout history</Text>
						{summary.payouts.length === 0 ? (
							<Text style={{ color: T.textMuted, fontSize: 13 }}>No payouts yet.</Text>
						) : (
							<View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border, padding: 0 }]}>
								{summary.payouts.map((p, i) => {
									const c = STATUS_COLOR[p.status] ?? T.textSec;
									return (
										<View key={p.id} style={[styles.listRow, i > 0 && { borderTopWidth: 1, borderTopColor: T.border }]}>
											<View style={{ flex: 1 }}>
												<Text style={[styles.rowTitle, { color: T.text }]}>{money(p.amount)}</Text>
												<Text style={{ color: T.textSec, fontSize: 12, marginTop: 2 }}>
													{date(p.createdAt)} · {p.deliveries} {p.deliveries === 1 ? 'delivery' : 'deliveries'}
												</Text>
											</View>
											<View style={[styles.pill, { backgroundColor: `${c}18` }]}>
												<Text style={{ color: c, fontSize: 11, fontWeight: '700' }}>{STATUS_LABEL[p.status] ?? p.status}</Text>
											</View>
										</View>
									);
								})}
							</View>
						)}
					</>
				)}
			</ScrollView>
		</KeyboardAvoidingWrapper>
	);
}

const styles = StyleSheet.create({
	container: { paddingHorizontal: 20, paddingBottom: 120 },
	title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, fontFamily: 'PlusJakartaSans_800ExtraBold' },
	sub: { fontSize: 13, marginTop: 4, marginBottom: 20, lineHeight: 19, fontFamily: 'PlusJakartaSans_400Regular' },
	error: { fontSize: 13, marginBottom: 12 },
	statRow: { flexDirection: 'row', gap: 10, marginBottom: 24 },
	stat: { flex: 1, borderWidth: 1, borderRadius: 4, padding: 14, gap: 4 },
	statValue: { fontSize: 18, fontWeight: '800', letterSpacing: -0.5 },
	statLabel: { fontSize: 11 },
	sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
	sectionTitle: { fontSize: 14, fontWeight: '700', marginBottom: 10 },
	card: { borderWidth: 1, borderRadius: 4, padding: 14, overflow: 'hidden' },
	bankRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
	bankName: { fontSize: 14, fontWeight: '700' },
	activeBadge: { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: 'rgba(26,158,95,0.12)' },
	activeText: { fontSize: 11, fontWeight: '700', color: '#1A9E5F' },
	addBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 4, borderWidth: 1, borderStyle: 'dashed', padding: 16 },
	listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
	rowTitle: { fontSize: 13, fontWeight: '700' },
	rowAmount: { fontSize: 14, fontWeight: '800' },
	pill: { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 },
});
