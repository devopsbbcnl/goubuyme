import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator, Modal, FlatList, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context/ThemeContext';
import api from '@/services/api';
import MfaCodeModal from '@/components/MfaCodeModal';

export const NIGERIAN_BANKS = [
	{ name: 'Access Bank', code: '044' },
	{ name: 'Fidelity Bank', code: '070' },
	{ name: 'First Bank', code: '011' },
	{ name: 'FCMB', code: '214' },
	{ name: 'GTBank', code: '058' },
	{ name: 'Kuda Bank', code: '50211' },
	{ name: 'Moniepoint MFB', code: '50515' },
	{ name: 'OPay', code: '999992' },
	{ name: 'PalmPay', code: '999991' },
	{ name: 'Polaris Bank', code: '076' },
	{ name: 'Stanbic IBTC', code: '221' },
	{ name: 'Sterling Bank', code: '232' },
	{ name: 'UBA', code: '033' },
	{ name: 'Union Bank', code: '032' },
	{ name: 'Wema Bank', code: '035' },
	{ name: 'Zenith Bank', code: '057' },
];

export interface SavedPayoutAccount {
	bankName: string;
	accountNumber: string;
	accountName: string;
	isRegistered: boolean;
}

interface Props {
	/** POST endpoint that saves the account, e.g. /company/me/payout-account. */
	endpoint: string;
	mfaEnabled: boolean;
	onSaved: (account: SavedPayoutAccount) => void;
	onCancel: () => void;
}

/**
 * Pick a bank, type the account number, check the name with the bank, then save.
 * The account name always comes from the bank lookup, never typed.
 */
export default function BankAccountForm({ endpoint, mfaEnabled, onSaved, onCancel }: Props) {
	const { theme: T } = useTheme();
	const [showPicker, setShowPicker] = useState(false);
	const [accNumber, setAccNumber] = useState('');
	const [bank, setBank] = useState<{ name: string; code: string } | null>(null);
	const [resolvedName, setResolvedName] = useState('');
	const [verifying, setVerifying] = useState(false);
	const [saving, setSaving] = useState(false);
	const [mfaModal, setMfaModal] = useState(false);
	const [mfaLoading, setMfaLoading] = useState(false);

	const verify = async () => {
		if (!bank || accNumber.length !== 10) {
			Alert.alert('Check the details', 'Select a bank and enter a 10-digit account number.');
			return;
		}
		setVerifying(true);
		try {
			const res = await api.get(`/payments/resolve-account?account_number=${accNumber}&bank_code=${bank.code}`);
			setResolvedName(res.data.data.accountName);
		} catch (e: any) {
			Alert.alert('Could not verify', e.response?.data?.message ?? 'Check the account number and bank, then try again.');
		} finally {
			setVerifying(false);
		}
	};

	const save = async (mfaCode?: string) => {
		if (!bank || !resolvedName) return;
		if (mfaEnabled && !mfaCode) {
			setMfaModal(true);
			return;
		}
		mfaCode ? setMfaLoading(true) : setSaving(true);
		try {
			const res = await api.post(
				endpoint,
				{ bankName: bank.name, bankCode: bank.code, accountNumber: accNumber, accountName: resolvedName },
				{ headers: mfaCode ? { 'X-MFA-Code': mfaCode } : {} },
			);
			setMfaModal(false);
			onSaved(res.data.data);
		} catch (e: any) {
			Alert.alert('Not saved', e.response?.data?.message ?? 'Could not save the bank account. Please try again.');
		} finally {
			setSaving(false);
			setMfaLoading(false);
		}
	};

	return (
		<View style={[styles.card, { backgroundColor: T.surface, borderColor: T.border }]}>
			<TouchableOpacity
				style={[styles.picker, { backgroundColor: T.surface2, borderColor: T.border }]}
				onPress={() => setShowPicker(true)}
			>
				<Text style={{ color: bank ? T.text : T.textMuted, fontSize: 14 }}>{bank ? bank.name : 'Select bank'}</Text>
				<Ionicons name="chevron-down" size={16} color={T.textMuted} />
			</TouchableOpacity>

			<TextInput
				value={accNumber}
				onChangeText={(t) => { setAccNumber(t.replace(/\D/g, '').slice(0, 10)); setResolvedName(''); }}
				placeholder="10-digit account number"
				placeholderTextColor={T.textMuted}
				keyboardType="numeric"
				maxLength={10}
				style={[styles.input, { backgroundColor: T.surface2, borderColor: T.border, color: T.text }]}
			/>

			{resolvedName ? (
				<View style={[styles.resolved, { backgroundColor: 'rgba(26,158,95,0.1)' }]}>
					<Ionicons name="checkmark-circle" size={16} color="#1A9E5F" />
					<Text style={styles.resolvedName}>{resolvedName}</Text>
				</View>
			) : null}

			<View style={{ flexDirection: 'row', gap: 10 }}>
				{!resolvedName ? (
					<TouchableOpacity style={[styles.btn, { backgroundColor: T.primary, flex: 1 }]} onPress={verify} disabled={verifying}>
						{verifying ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.btnText}>Verify</Text>}
					</TouchableOpacity>
				) : (
					<TouchableOpacity style={[styles.btn, { backgroundColor: '#1A9E5F', flex: 1 }]} onPress={() => save()} disabled={saving}>
						{saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.btnText}>Save account</Text>}
					</TouchableOpacity>
				)}
				<TouchableOpacity style={[styles.btn, { backgroundColor: T.surface2, borderWidth: 1, borderColor: T.border }]} onPress={onCancel}>
					<Text style={[styles.btnText, { color: T.textSec }]}>Cancel</Text>
				</TouchableOpacity>
			</View>

			<MfaCodeModal
				visible={mfaModal}
				onCancel={() => setMfaModal(false)}
				onConfirm={(code) => save(code)}
				loading={mfaLoading}
				title="Confirm payout account"
				subtitle="Enter your authenticator code to save this bank account."
			/>

			<Modal visible={showPicker} transparent animationType="slide">
				<TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={() => setShowPicker(false)} />
				<View style={[styles.sheet, { backgroundColor: T.surface }]}>
					<Text style={[styles.sheetTitle, { color: T.text }]}>Select bank</Text>
					<FlatList
						data={NIGERIAN_BANKS}
						keyExtractor={(b) => b.code}
						renderItem={({ item }) => (
							<TouchableOpacity
								style={[styles.option, { borderBottomColor: T.border }]}
								onPress={() => { setBank(item); setShowPicker(false); setResolvedName(''); }}
							>
								<Text style={{ color: T.text, fontSize: 14, fontWeight: '500' }}>{item.name}</Text>
								{bank?.code === item.code && <Ionicons name="checkmark" size={18} color={T.primary} />}
							</TouchableOpacity>
						)}
					/>
				</View>
			</Modal>
		</View>
	);
}

const styles = StyleSheet.create({
	card: { borderRadius: 4, borderWidth: 1, padding: 14, gap: 12 },
	picker: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderRadius: 4, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 12 },
	input: { borderRadius: 4, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 12, fontSize: 14 },
	resolved: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 4, padding: 10 },
	resolvedName: { fontSize: 13, fontWeight: '700', color: '#1A9E5F' },
	btn: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
	btnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
	overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
	sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, maxHeight: '60%' },
	sheetTitle: { fontSize: 16, fontWeight: '800', marginBottom: 12 },
	option: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1 },
});
