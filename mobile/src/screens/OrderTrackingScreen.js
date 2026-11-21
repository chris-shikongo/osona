import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, AppState, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';
import PaymentProofForm from '../components/PaymentProofForm';
import StatusPill from '../components/StatusPill';
import { ORDER_STATUS, colors, font, formatDateTime, formatNAD, spacing, toCents } from '../theme';

const STEPS = ['pending_payment_verification', 'accepted_shopping', 'out_for_delivery', 'delivered'];

export default function OrderTrackingScreen({ route, navigation }) {
  const { orderId } = route.params;
  const [order, setOrder] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const { order: o } = await api.getOrder(orderId);
      setOrder(o);
      setError(null);
      navigation.setOptions({ title: o.reference });
    } catch (e) {
      setError(e.message);
    }
  }, [orderId, navigation]);

  useEffect(() => {
    load();
    // Live updates: Supabase Realtime tells us the order row changed; we re-read it from the API.
    const channel = supabase
      .channel(`order-${orderId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${orderId}` }, load)
      .subscribe();
    const appState = AppState.addEventListener('change', (s) => s === 'active' && load());
    const focus = navigation.addListener('focus', load);
    return () => {
      supabase.removeChannel(channel);
      appState.remove();
      focus();
    };
  }, [orderId, load, navigation]);

  if (!order) {
    return (
      <View style={[styles.screen, styles.center]}>
        {error ? <Text style={styles.muted}>{error}</Text> : <ActivityIndicator color={colors.primary} />}
      </View>
    );
  }

  const cancelled = order.order_status === 'cancelled';
  const currentStep = STEPS.indexOf(order.order_status);
  const needsProof = !cancelled && ['awaiting_proof', 'rejected'].includes(order.payment_status);
  const variance = order.final_goods_amount != null ? toCents(order.final_goods_amount) - toCents(order.goods_estimate) : null;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.ref}>{order.reference}</Text>
          <Text style={styles.muted}>Placed {formatDateTime(order.created_at)}</Text>
          <View style={{ marginTop: spacing.sm }}><StatusPill status={order.order_status} long /></View>
        </View>

        {/* Delivery code: the most important thing while the order is on the road */}
        {order.delivery_code && (
          <View style={styles.codeBox}>
            <Text style={styles.codeLabel}>Your delivery code</Text>
            <Text style={styles.code} selectable>{order.delivery_code}</Text>
            <Text style={styles.codeHint}>Give this code to the rider only when your groceries are in your hands.</Text>
          </View>
        )}

        {cancelled ? (
          <View style={[styles.banner, styles.bannerGrey]}>
            <Text style={styles.bannerTitle}>This order was cancelled</Text>
            {order.cancelled_reason && <Text style={styles.body}>Reason: {order.cancelled_reason}</Text>}
            {order.payment_status === 'verified' && <Text style={styles.body}>Your payment will be refunded.</Text>}
          </View>
        ) : (
          <View style={styles.card}>
            {STEPS.map((step, i) => {
              const done = i < currentStep || order.order_status === 'delivered';
              const active = i === currentStep && order.order_status !== 'delivered';
              const time = order.order_status_history?.find((h) => h.status === step)?.created_at;
              return (
                <View key={step} style={styles.step}>
                  <View style={[styles.dot, done && styles.dotDone, active && styles.dotActive]}>
                    <Text style={styles.dotText}>{done ? '✓' : i + 1}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.stepLabel, (done || active) && styles.stepLabelOn]}>{ORDER_STATUS[step].label}</Text>
                    {time && <Text style={styles.muted}>{formatDateTime(time)}</Text>}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Payment */}
        {order.payment_status === 'pending_verification' && !cancelled && (
          <View style={[styles.banner, styles.bannerAmber]}>
            <Text style={styles.body}>We received your proof of payment and are checking it against our statement.</Text>
          </View>
        )}
        {order.payment_status === 'rejected' && !cancelled && (
          <View style={[styles.banner, styles.bannerRed]}>
            <Text style={styles.bannerTitle}>We could not confirm your payment</Text>
            {order.rejection_reason && <Text style={styles.body}>{order.rejection_reason}</Text>}
            <Text style={styles.body}>Please check the details below and send your proof of payment again.</Text>
          </View>
        )}
        {needsProof && (
          <View style={styles.card}>
            <Text style={styles.body}>Amount to pay: <Text style={styles.strong}>{formatNAD(toCents(order.total_amount))}</Text></Text>
            <PaymentProofForm order={order} onSubmitted={load} />
          </View>
        )}

        {/* Rider */}
        {order.driver && !cancelled && order.order_status !== 'delivered' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Your rider</Text>
            <View style={styles.riderRow}>
              <Text style={[styles.body, { flex: 1 }]}><Text style={styles.strong}>{order.driver.name}</Text> · {order.driver.vehicle_type}</Text>
              <Pressable style={styles.callBtn} onPress={() => Linking.openURL(`tel:${order.driver.phone}`)}>
                <Text style={styles.callText}>Call</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Receipt */}
        {order.final_goods_amount != null && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Woermann Brock receipt</Text>
            {order.receipt_signed_url ? (
              <Pressable onPress={() => Linking.openURL(order.receipt_signed_url)}>
                <Image source={{ uri: order.receipt_signed_url }} style={styles.receipt} resizeMode="contain" />
                <Text style={styles.link}>Tap to open full size</Text>
              </Pressable>
            ) : order.photos_purged_at ? (
              <Text style={[styles.muted, { marginBottom: spacing.sm }]}>The receipt photo was deleted after 12 months, as set out in our privacy notice.</Text>
            ) : null}
            <Row label="Estimated goods (paid)" value={formatNAD(toCents(order.goods_estimate))} />
            <Row label="Actual till receipt" value={formatNAD(toCents(order.final_goods_amount))} />
            {variance !== 0 && (
              <Text style={[styles.muted, { marginTop: spacing.sm }]}>
                {variance < 0
                  ? `Your groceries cost ${formatNAD(-variance)} less than estimated. Our team will settle the difference with you.`
                  : `Your groceries cost ${formatNAD(variance)} more than estimated. Our team will contact you about the difference.`}
              </Text>
            )}
          </View>
        )}

        {/* Items */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Items</Text>
          {order.order_items.map((i) => (
            <Row key={i.sku} label={`${i.quantity} × ${i.name}`} value={formatNAD(toCents(i.line_total))} />
          ))}
          <View style={styles.divider} />
          <Row label="Delivery fee" value={formatNAD(toCents(order.delivery_fee))} />
          <Row label="Total paid / to pay" value={formatNAD(toCents(order.total_amount))} strong />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Row({ label, value, strong }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.body, { flex: 1, paddingRight: spacing.sm }, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.body, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2, gap: spacing.md },
  card: { backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  ref: { fontSize: font.title, fontWeight: '800', color: colors.text },
  sectionTitle: { fontSize: font.large, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  body: { fontSize: font.body, color: colors.text },
  strong: { fontWeight: '700' },
  muted: { fontSize: font.small, color: colors.muted, marginTop: 2 },
  link: { color: colors.primary, fontSize: font.small, textAlign: 'center', marginBottom: spacing.sm },
  codeBox: { backgroundColor: colors.primary, borderRadius: 14, padding: spacing.lg, alignItems: 'center' },
  codeLabel: { color: '#D8EFE6', fontSize: font.body },
  code: { color: '#fff', fontSize: 48, fontWeight: '800', letterSpacing: 12, marginVertical: spacing.xs },
  codeHint: { color: '#fff', fontSize: font.small, textAlign: 'center' },
  banner: { borderRadius: 12, padding: spacing.lg, gap: spacing.xs },
  bannerAmber: { backgroundColor: colors.warningBg },
  bannerRed: { backgroundColor: '#FDE8E7' },
  bannerGrey: { backgroundColor: '#EEF0EF' },
  bannerTitle: { fontSize: font.body, fontWeight: '800', color: colors.text },
  step: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.sm, gap: spacing.md },
  dot: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: colors.primary },
  dotActive: { backgroundColor: colors.accent },
  dotText: { color: '#fff', fontWeight: '800' },
  stepLabel: { fontSize: font.body, color: colors.muted },
  stepLabelOn: { color: colors.text, fontWeight: '600' },
  riderRow: { flexDirection: 'row', alignItems: 'center' },
  callBtn: { backgroundColor: colors.primary, borderRadius: 8, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  callText: { color: '#fff', fontWeight: '700' },
  receipt: { height: 260, borderRadius: 8, backgroundColor: colors.background, marginBottom: spacing.xs },
  row: { flexDirection: 'row', paddingVertical: 3 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.sm },
});
