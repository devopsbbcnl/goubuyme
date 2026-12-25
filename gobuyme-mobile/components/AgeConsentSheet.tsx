import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { router, useSegments } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context/ThemeContext';
import { CenteredKeyboardModal } from '@/components/ui/CenteredKeyboardModal';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { radius } from '@/theme';
import { registerAgeConsentSheet } from '@/services/ageDeclaration';

const DOC_SCREENS = ['terms-of-service', 'privacy-policy'];

/**
 * The "one last step" sheet a first-time Google / Apple user sees before their account is created:
 * two checkboxes (18 or older, Terms + Privacy) with readable policy links, and a Create account button.
 * Mounted once in the root layout; opened through askAgeAndTerms() in services/ageDeclaration.ts.
 */
export function AgeConsentSheet() {
	const { theme: T } = useTheme();
	const segments = useSegments();
	const [open, setOpen] = useState(false);
	const [adult, setAdult] = useState(false);
	const [agreed, setAgreed] = useState(false);
	// While the person reads the Terms or Privacy Policy the sheet steps aside, then comes back.
	const [readingDoc, setReadingDoc] = useState(false);
	const docShown = useRef(false);
	const resolver = useRef<((ok: boolean) => void) | null>(null);

	const finish = useCallback((ok: boolean) => {
		resolver.current?.(ok);
		resolver.current = null;
		setOpen(false);
		setReadingDoc(false);
		setAdult(false);
		setAgreed(false);
	}, []);

	useEffect(
		() =>
			registerAgeConsentSheet(
				() =>
					new Promise<boolean>((resolve) => {
						resolver.current?.(false); // a second request replaces an unanswered one
						resolver.current = resolve;
						setAdult(false);
						setAgreed(false);
						setReadingDoc(false);
						setOpen(true);
					}),
			),
		[],
	);

	// Bring the sheet back once the person leaves the policy screen.
	const onDocScreen = DOC_SCREENS.includes(segments[segments.length - 1] ?? '');
	useEffect(() => {
		if (!readingDoc) return;
		if (onDocScreen) docShown.current = true;
		else if (docShown.current) {
			docShown.current = false;
			setReadingDoc(false);
		}
	}, [readingDoc, onDocScreen]);

	const openDoc = (screen: 'terms-of-service' | 'privacy-policy') => {
		docShown.current = false;
		setReadingDoc(true);
		router.push(`/(customer)/${screen}` as never);
	};

	const box = (checked: boolean) => [
		styles.checkbox,
		{ backgroundColor: checked ? T.primary : 'transparent', borderColor: checked ? T.primary : T.border },
	];

	return (
		<CenteredKeyboardModal
			visible={open && !readingDoc}
			onRequestClose={() => finish(false)}
			onBackdropPress={() => finish(false)}
			cardStyle={{ backgroundColor: T.surface, borderRadius: radius.md }}
		>
			<ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
				<View style={styles.header}>
					<View style={[styles.iconWrap, { backgroundColor: T.primaryTint }]}>
						<Ionicons name="person-add-outline" size={22} color={T.primary} />
					</View>
					<TouchableOpacity
						onPress={() => finish(false)}
						hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
						accessibilityLabel="Close"
					>
						<Ionicons name="close" size={22} color={T.textSec} />
					</TouchableOpacity>
				</View>

				<Text style={[styles.title, { color: T.text }]}>One last step</Text>
				<Text style={[styles.subtitle, { color: T.textSec }]}>
					You're creating a new GoBuyMe account. Please confirm the two points below to finish.
				</Text>

				<TouchableOpacity
					activeOpacity={0.7}
					onPress={() => setAdult((v) => !v)}
					style={styles.row}
					accessibilityRole="checkbox"
					accessibilityState={{ checked: adult }}
				>
					<View style={box(adult)}>{adult && <Ionicons name="checkmark" size={13} color="#fff" />}</View>
					<Text style={[styles.rowText, { color: T.text }]}>I confirm that I am 18 years of age or older.</Text>
				</TouchableOpacity>

				<TouchableOpacity
					activeOpacity={0.7}
					onPress={() => setAgreed((v) => !v)}
					style={styles.row}
					accessibilityRole="checkbox"
					accessibilityState={{ checked: agreed }}
				>
					<View style={box(agreed)}>{agreed && <Ionicons name="checkmark" size={13} color="#fff" />}</View>
					<Text style={[styles.rowText, { color: T.text }]}>
						I agree to the{' '}
						<Text style={[styles.link, { color: T.primary }]} onPress={() => openDoc('terms-of-service')}>
							Terms of Service
						</Text>
						{' '}and{' '}
						<Text style={[styles.link, { color: T.primary }]} onPress={() => openDoc('privacy-policy')}>
							Privacy Policy
						</Text>
						.
					</Text>
				</TouchableOpacity>

				<View style={{ marginTop: 8 }}>
					<PrimaryButton onPress={() => finish(true)} disabled={!adult || !agreed}>
						Create account
					</PrimaryButton>
				</View>
				<TouchableOpacity onPress={() => finish(false)} style={styles.cancel}>
					<Text style={[styles.cancelText, { color: T.textSec }]}>Cancel</Text>
				</TouchableOpacity>
			</ScrollView>
		</CenteredKeyboardModal>
	);
}

const styles = StyleSheet.create({
	body: { padding: 22, gap: 14 },
	header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
	iconWrap: { width: 44, height: 44, borderRadius: 9999, alignItems: 'center', justifyContent: 'center' },
	title: { fontSize: 20, fontFamily: 'PlusJakartaSans_800ExtraBold' },
	subtitle: { fontSize: 14, lineHeight: 20, fontFamily: 'PlusJakartaSans_500Medium', marginTop: -6 },
	row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 4 },
	checkbox: {
		width: 20,
		height: 20,
		borderRadius: radius.sm,
		borderWidth: 1.5,
		alignItems: 'center',
		justifyContent: 'center',
		marginTop: 1,
	},
	rowText: { flex: 1, fontSize: 14, lineHeight: 21, fontFamily: 'PlusJakartaSans_500Medium' },
	link: { fontFamily: 'PlusJakartaSans_700Bold' },
	cancel: { alignItems: 'center', paddingVertical: 6 },
	cancelText: { fontSize: 14, fontFamily: 'PlusJakartaSans_600SemiBold' },
});
