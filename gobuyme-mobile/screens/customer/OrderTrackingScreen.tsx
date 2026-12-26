import React, { useEffect, useState } from 'react';
import {
	View,
	Text,
	StyleSheet,
	ScrollView,
	TouchableOpacity,
	ActivityIndicator,
	Linking,
	Alert,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context/ThemeContext';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import TrackingMap from '@/components/maps/TrackingMap';
import { useOrderTracking, OrderStatus } from '@/hooks/useOrderTracking';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '@/services/api';
import { liveEtaLabel } from '@/utils/eta';
import { TourTarget, useAutoTour } from '@/components/tour/TourTarget';
import { ScreenHelpButton } from '@/components/tour/HelpBits';

function formatCountdown(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const m = Math.floor(total / 60);
	const s = total % 60;
	return `${m}:${s.toString().padStart(2, '0')}`;
}

const STEPS: OrderStatus[] = [
	'PENDING',
	'PREPARING',
	'READY',
	'IN_TRANSIT',
	'DELIVERED',
];
const LABELS = [
	'Processing',
	'Preparing Food',
	'Ready for Pickup',
	'Rider on the way',
	'Delivered',
];
const STATUS_COLORS = ['#F5A623', '#F5A623', '#1A9E5F', '#1A6EFF', '#1A9E5F'];

function statusToStep(status: OrderStatus): number {
	if (status === 'PENDING' || status === 'CONFIRMED') return 0;
	if (status === 'ACCEPTED' || status === 'PREPARING') return 1;
	if (status === 'READY') return 2;
	if (status === 'PICKED_UP' || status === 'IN_TRANSIT') return 3;
	if (status === 'DELIVERED') return 4;
	return 0;
}

export default function OrderTrackingScreen() {
	const { theme: T } = useTheme();
	const insets = useSafeAreaInsets();
	const params = useLocalSearchParams<{
		orderId?: string;
		orderNumber?: string;
		estimatedTime?: string;
	}>();

	const orderId = params.orderId ?? null;
	const orderNumber = params.orderNumber ?? '';

	const {
		status,
		riderLocation,
		vendorLocation,
		customerLocation,
		rider,
		deliveryPin,
		items,
		cancellableUntil,
		isCancellable,
		refresh,
	} = useOrderTracking(orderId);
	const step = statusToStep(status);
	const done = status === 'DELIVERED';
	const cancelled = status === 'CANCELLED';

	const [cancelling, setCancelling] = useState(false);
	const [now, setNow] = useState(Date.now());

	// Tick once a second while a live cancellation window is open so the countdown
	// stays accurate and the button disappears the moment it lapses.
	const windowMs = cancellableUntil ? new Date(cancellableUntil).getTime() - now : 0;
	const showCancel = isCancellable && windowMs > 0 && !cancelling;

	useEffect(() => {
		if (!isCancellable || !cancellableUntil) return;
		setNow(Date.now());
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, [isCancellable, cancellableUntil]);

	const handleCancelOrder = () => {
		if (!orderId) return;
		Alert.alert(
			'Cancel this order?',
			"You can cancel free of charge while the vendor hasn't accepted it yet. Any payment made is refunded to your GoBuyMe store credit.",
			[
				{ text: 'Keep order', style: 'cancel' },
				{
					text: 'Cancel order',
					style: 'destructive',
					onPress: async () => {
						try {
							setCancelling(true);
							await api.post(`/orders/${orderId}/cancel`, {
								reason: 'Cancelled by customer',
							});
							await refresh();
							Alert.alert(
								'Order cancelled',
								'Your order has been cancelled. Any payment has been refunded to your store credit.',
							);
						} catch (e: any) {
							Alert.alert(
								'Could not cancel',
								e?.response?.data?.message ??
									'This order can no longer be cancelled. Please contact support if you need help.',
							);
							refresh();
						} finally {
							setCancelling(false);
						}
					},
				},
			],
		);
	};
	// Show the PIN once the order is live and until it's delivered — the customer reads
	// it to the rider at handover to confirm delivery.
	const showPin = !!deliveryPin && !done && !cancelled;
	const inTransit = status === 'PICKED_UP' || status === 'IN_TRANSIT';
	// Counted from the rider's live position, not the estimate made when the order was placed.
	const etaLabel = inTransit ? liveEtaLabel(riderLocation, customerLocation) : null;

	useAutoTour('customer.tracking', !!orderId && !done && !cancelled && !cancelling);

	const handleCall = () => {
		if (!rider?.phone) return;
		Linking.openURL(`tel:${rider.phone}`).catch(() => {
			Alert.alert('Error', 'Unable to make a call. Please check your phone settings.');
		});
	};

	const handleMessage = () => {
		if (!orderId) return;
		router.push(`/chat?orderId=${orderId}`);
	};

	return (
		<View style={{ flex: 1, backgroundColor: T.bg }}>
			<View style={[styles.header, { borderBottomColor: T.border, paddingTop: insets.top + 16 }]}>
				<TouchableOpacity
					onPress={() => router.back()}
					hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
				>
					<Ionicons name="arrow-back" size={22} color={T.text} />
				</TouchableOpacity>
				<Text style={[styles.headerTitle, { color: T.text }]}>
					Order Tracking
				</Text>
				<ScreenHelpButton tourId="customer.tracking" />
			</View>

			<ScrollView
				contentContainerStyle={{ paddingBottom: 100 }}
				showsVerticalScrollIndicator={false}
			>
				<View style={styles.mapContainer}>
					<TrackingMap
						vendor={vendorLocation}
						customer={customerLocation}
						riderPosition={riderLocation}
					/>

					{etaLabel && (
						<View style={styles.etaChip}>
							<Ionicons name="flash" size={12} color={T.primary} />
							<Text style={styles.etaText}>{etaLabel === 'Arriving' ? 'Arriving now' : `${etaLabel} away`}</Text>
						</View>
					)}

					<View style={[styles.liveBadge, { backgroundColor: T.primary }]}>
						<View style={styles.liveDot} />
						<Text style={styles.liveText}>LIVE</Text>
					</View>
				</View>

				<TourTarget id="tracking.status">
				<View
					style={[
						styles.card,
						{ backgroundColor: T.surface, borderColor: T.border },
					]}
				>
					<View style={styles.statusRow}>
						<View
							style={[
								styles.statusIcon,
								{ backgroundColor: `${STATUS_COLORS[step]}22` },
							]}
						>
							<Ionicons
								name={done ? 'checkmark-circle' : 'time-outline'}
								size={22}
								color={STATUS_COLORS[step]}
							/>
						</View>
						<View>
							<Text style={[styles.statusLabel, { color: T.text }]}>
								{LABELS[step]}
							</Text>
							{orderNumber ? (
								<Text style={[styles.orderId, { color: T.textSec }]}>
									Order #{orderNumber}
								</Text>
							) : null}
						</View>
					</View>

					<View style={styles.progressRow}>
						{STEPS.map((_, i) => (
							<React.Fragment key={i}>
								<View
									style={[
										styles.stepDot,
										{
											backgroundColor: i <= step ? T.primary : T.surface3,
											borderWidth: i === step ? 2 : 0,
											borderColor: T.primaryLight,
										},
									]}
								>
									{i < step && (
										<Ionicons name="checkmark" size={10} color="#fff" />
									)}
									{i === step && <View style={styles.stepInner} />}
								</View>
								{i < STEPS.length - 1 && (
									<View
										style={[
											styles.stepLine,
											{ backgroundColor: i < step ? T.primary : T.surface3 },
										]}
									/>
								)}
							</React.Fragment>
						))}
					</View>
				</View>
				</TourTarget>

				{(showCancel || cancelling) && (
					<TourTarget id="tracking.cancel">
					<View
						style={[
							styles.card,
							{ backgroundColor: T.surface, borderColor: T.border },
						]}
					>
						<Text style={[styles.sectionLabel, { color: T.textSec }]}>
							Changed your mind?
						</Text>
						<Text style={[styles.cancelHint, { color: T.textSec }]}>
							{cancelling
								? 'Cancelling your order…'
								: `You can cancel this order for the next ${formatCountdown(windowMs)}, until the vendor accepts it.`}
						</Text>
						<TouchableOpacity
							style={[styles.cancelBtn, { borderColor: T.error }]}
							activeOpacity={0.75}
							disabled={cancelling}
							onPress={handleCancelOrder}
						>
							{cancelling ? (
								<ActivityIndicator size="small" color={T.error} />
							) : (
								<Text style={[styles.cancelBtnText, { color: T.error }]}>
									Cancel Order
								</Text>
							)}
						</TouchableOpacity>
					</View>
					</TourTarget>
				)}

				{orderId && (
					<TourTarget id="tracking.help">
					<TouchableOpacity
						activeOpacity={0.8}
						onPress={() => router.push({ pathname: '/help/new', params: { orderId, orderNumber } })}
						style={[styles.card, styles.helpRow, { backgroundColor: T.surface, borderColor: T.border }]}
					>
						<Ionicons name="help-buoy-outline" size={20} color={T.primary} />
						<Text style={[styles.helpText, { color: T.text }]}>Get help with this order</Text>
						<Ionicons name="chevron-forward" size={16} color={T.textMuted} />
					</TouchableOpacity>
					</TourTarget>
				)}

				{items.length > 0 && (
					<View
						style={[
							styles.card,
							{ backgroundColor: T.surface, borderColor: T.border },
						]}
					>
						<Text style={[styles.sectionLabel, { color: T.textSec }]}>
							Order Items
						</Text>
						{items.map((item, i) => (
							<View
								key={item.id}
								style={[
									styles.itemRow,
									i < items.length - 1 && { borderBottomWidth: 1, borderBottomColor: T.border },
								]}
							>
								<View style={styles.itemLeft}>
									<View style={[styles.qtyBadge, { backgroundColor: T.primaryTint }]}>
										<Text style={[styles.qtyText, { color: T.primary }]}>{item.quantity}×</Text>
									</View>
									<View style={{ flex: 1 }}>
										<Text style={[styles.itemName, { color: T.text }]}>{item.name}</Text>
										{item.selections.map((s, si) => (
											<Text key={si} style={[styles.itemOption, { color: T.textSec }]}>
												+ {s.label}{s.price > 0 ? ` (₦${s.price.toLocaleString()})` : ''}
											</Text>
										))}
									</View>
								</View>
								<Text style={[styles.itemPrice, { color: T.text }]}>
									₦{(item.price * item.quantity).toLocaleString()}
								</Text>
							</View>
						))}
					</View>
				)}

				{showPin && (
					<TourTarget id="tracking.pin">
					<View
						style={[
							styles.pinCard,
							{ backgroundColor: T.primaryTint, borderColor: T.primary },
						]}
					>
						<View style={styles.pinHeader}>
							<Ionicons name="lock-closed" size={16} color={T.primary} />
							<Text style={[styles.pinLabel, { color: T.primary }]}>
								Delivery PIN
							</Text>
						</View>
						<Text style={[styles.pinValue, { color: T.text }]}>
							{deliveryPin!.split('').join('  ')}
						</Text>
						<Text style={[styles.pinHint, { color: T.textSec }]}>
							Share this PIN with your rider only when your order is in your hands.
						</Text>
					</View>
					</TourTarget>
				)}

				<TourTarget id="tracking.rider">
				{rider ? (
					<View
						style={[
							styles.card,
							{ backgroundColor: T.surface, borderColor: T.border },
						]}
					>
						<View style={styles.riderRow}>
							<View
								style={[styles.riderAvatar, { backgroundColor: T.surface3 }]}
							>
								<Ionicons name="person" size={22} color={T.textSec} />
							</View>
							<View style={{ flex: 1 }}>
								<Text style={[styles.riderName, { color: T.text }]}>
									{rider.name}
								</Text>
								<View
									style={{
										flexDirection: 'row',
										alignItems: 'center',
										gap: 4,
										marginTop: 2,
									}}
								>
									<Ionicons name="star" size={12} color={T.star} />
									<Text style={[styles.riderMeta, { color: T.textSec }]}>
										{rider.rating.toFixed(1)}
										{rider.vehicleType ? ` · ${rider.vehicleType}` : ''}
									</Text>
								</View>
							</View>
							{rider.phone ? (
								<TouchableOpacity
									style={[
										styles.contactBtn,
										{ backgroundColor: T.primaryTint },
									]}
									onPress={handleCall}
								>
									<Ionicons name="call-outline" size={18} color={T.primary} />
								</TouchableOpacity>
							) : null}
							<TouchableOpacity
								style={[styles.contactBtn, { backgroundColor: T.primaryTint }]}
								onPress={handleMessage}
							>
								<Ionicons
									name="chatbubble-outline"
									size={18}
									color={T.primary}
								/>
							</TouchableOpacity>
						</View>
					</View>
				) : (
					!done && (
						<View
							style={[
								styles.card,
								{ backgroundColor: T.surface, borderColor: T.border },
							]}
						>
							<View style={styles.riderRow}>
								<View
									style={[styles.riderAvatar, { backgroundColor: T.surface3 }]}
								>
									<Ionicons
										name="bicycle-outline"
										size={22}
										color={T.textSec}
									/>
								</View>
								<View style={{ flex: 1 }}>
									<Text style={[styles.riderName, { color: T.textSec }]}>
										Waiting for a rider
									</Text>
									<Text style={[styles.riderMeta, { color: T.textMuted }]}>
										A rider will be assigned once your order is ready
									</Text>
								</View>
							</View>
						</View>
					)
				)}
				</TourTarget>
			</ScrollView>

			{done && (
				<View style={{ padding: 20, paddingBottom: 36 }}>
					<PrimaryButton onPress={() => router.replace('/(customer)')}>
						Rate Your Order
					</PrimaryButton>
				</View>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	header: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
		paddingHorizontal: 20,
		paddingBottom: 16,
		borderBottomWidth: 1,
	},
	headerTitle: { fontSize: 20, fontWeight: '800' },
	mapContainer: {
		marginHorizontal: 20,
		borderRadius: 4,
		height: 220,
		overflow: 'hidden',
		position: 'relative',
	},
	etaChip: {
		position: 'absolute',
		bottom: 12,
		right: 12,
		backgroundColor: 'rgba(0,0,0,0.75)',
		borderRadius: 4,
		paddingVertical: 5,
		paddingHorizontal: 10,
		flexDirection: 'row',
		alignItems: 'center',
		gap: 5,
	},
	etaText: { fontSize: 12, fontWeight: '700', color: '#fff' },
	liveBadge: {
		position: 'absolute',
		top: 12,
		left: 12,
		borderRadius: 4,
		paddingVertical: 4,
		paddingHorizontal: 10,
		flexDirection: 'row',
		alignItems: 'center',
		gap: 5,
	},
	liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' },
	liveText: {
		fontSize: 10,
		fontWeight: '800',
		color: '#fff',
		letterSpacing: 1,
	},
	card: {
		marginHorizontal: 20,
		marginTop: 16,
		borderRadius: 4,
		padding: 20,
		borderWidth: 1,
	},
	statusRow: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 12,
		marginBottom: 16,
	},
	statusIcon: {
		width: 44,
		height: 44,
		borderRadius: 4,
		alignItems: 'center',
		justifyContent: 'center',
	},
	statusLabel: { fontSize: 17, fontWeight: '700' },
	orderId: { fontSize: 12, marginTop: 2 },
	sectionLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 10 },
	cancelHint: { fontSize: 13, lineHeight: 18, marginBottom: 14 },
	helpRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
	helpText: { flex: 1, fontSize: 14, fontWeight: '700' },
	cancelBtn: {
		height: 44,
		borderRadius: 4,
		borderWidth: 1.5,
		alignItems: 'center',
		justifyContent: 'center',
	},
	cancelBtnText: { fontSize: 14, fontWeight: '700' },
	itemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
	itemLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
	qtyBadge: { borderRadius: 4, paddingHorizontal: 7, paddingVertical: 3 },
	qtyText: { fontSize: 12, fontWeight: '700' },
	itemName: { fontSize: 14, fontWeight: '500' },
	itemOption: { fontSize: 12, marginTop: 2 },
	itemPrice: { fontSize: 14, fontWeight: '700' },
	progressRow: { flexDirection: 'row', alignItems: 'center' },
	stepDot: {
		width: 24,
		height: 24,
		borderRadius: 4,
		alignItems: 'center',
		justifyContent: 'center',
	},
	stepInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
	stepLine: { flex: 1, height: 2 },
	pinCard: {
		marginHorizontal: 20,
		marginTop: 16,
		borderRadius: 4,
		padding: 20,
		borderWidth: 1,
		alignItems: 'center',
	},
	pinHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
	pinLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
	pinValue: { fontSize: 34, fontWeight: '800', letterSpacing: 4, marginTop: 8 },
	pinHint: { fontSize: 12, textAlign: 'center', marginTop: 6, lineHeight: 17 },
	riderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
	riderAvatar: {
		width: 46,
		height: 46,
		borderRadius: 23,
		alignItems: 'center',
		justifyContent: 'center',
	},
	riderName: { fontSize: 14, fontWeight: '700' },
	riderMeta: { fontSize: 12 },
	contactBtn: {
		width: 40,
		height: 40,
		borderRadius: 4,
		alignItems: 'center',
		justifyContent: 'center',
	},
});
