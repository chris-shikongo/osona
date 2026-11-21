import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { api } from '../lib/api';
import { useCart } from '../context/CartContext';
import { useSession } from '../context/SessionContext';
import PriceBreakdown from '../components/PriceBreakdown';
import PrimaryButton from '../components/PrimaryButton';
import PaymentProofForm from '../components/PaymentProofForm';
import { PAYMENT_METHODS, colors, font, formatNAD, spacing, toCents } from '../theme';

/**
 * Stage 1 "review": server-confirmed estimate, delivery address, payment method → Place order
 * Stage 2 "pay":    order reference + payee details → upload screenshot and/or SMS reference
 * Stage 3 "done":   Pending Payment Verification confirmation
 */
export default function CheckoutScreen({ navigation }) {
  const cart = useCart();
  const { profile } = useSession();
  const [stage, setStage] = useState('review');
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(true);
  const [method, setMethod] = useState(null);
  const [notes, setNotes] = useState('');
  const [placing, setPlacing] = useState(false);
  const [order, setOrder] = useState(null);

  // Confirm prices and availability with the server before the customer commits.
  useEffect(() => {
    let cancelled = false;
    api.quote(cart.toOrderItems())
      .then(({ quote: q }) => !cancelled && setQuote(q))
      .catch((e) => {
        if (cancelled) return;
        if (e.code === 'ITEM_UNAVAILABLE' && Array.isArray(e.details)) {
          cart.removeItems(e.details);
          Alert.alert('Cart updated', 'Some items just sold out and were removed. Please review your cart.', [
            { text: 'OK', onPress: () => navigation.goBack() },
          ]);
        } else {
          Alert.alert('Could not confirm prices', e.message);
        }
      })
      .finally(() => !cancelled && setQuoting(false));
    return () => { cancelled = true; };
    // Quote once per visit to this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Warn before leaving once an order exists but payment proof hasn't been sent.
  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', (e) => {
      if (stage !== 'pay') return;
      e.preventDefault();
      Alert.alert('Payment not submitted', 'Your order is saved, but we can only start shopping once you send proof of payment.', [
        { text: 'Stay', style: 'cancel' },
        { text: 'Leave anyway', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
      ]);
    });
    return unsub;
  }, [navigation, stage]);

  const placeOrder = async () => {
    setPlacing(true);
    try {
      const { order: created } = await api.createOrder({ items: cart.toOrderItems(), paymentMethod: method, notes });
      setOrder(created);
      cart.clear();
      setStage('pay');
    } catch (e) {
      Alert.alert('Order not placed', e.message);
    } finally {
      setPlacing(false);
    }
  };

  if (stage === 'pay') return <PaymentStage order={order} onDone={() => setStage('done')} />;
  if (stage === 'done') {
    return (
      <DoneStage
        order={order}
        onTrack={() => navigation.replace('OrderTracking', { orderId: order.id })}
        onFinish={() => navigation.popToTop()}
      />
    );
  }

  const goodsCents = quote ? toCents(quote.goods_estimate) : cart.goodsCents;
  const deliveryCents = quote ? toCents(quote.delivery_fee) : profile?.zone ? toCents(profile.zone.delivery_fee) : null;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Section title="Order estimate">
          {quoting ? <ActivityIndicator color={colors.primary} /> : (
            <PriceBreakdown goodsCents={goodsCents} deliveryCents={deliveryCents} zoneName={profile?.zone?.name} />
          )}
        </Section>

        <Section title="Deliver to">
          <View style={styles.card}>
            <Text style={styles.strong}>{profile?.name}</Text>
            <Text style={styles.body}>{profile?.address}</Text>
            <Text style={styles.muted}>{profile?.zone?.name}{profile?.latitude ? ' · GPS pin saved' : ''}</Text>
            <TextInput
              style={styles.notes}
              placeholder="Notes for the rider (e.g. blue gate, call on arrival)"
              value={notes}
              onChangeText={setNotes}
              maxLength={300}
              multiline
            />
          </View>
        </Section>

        <Section title="How will you pay?">
          {PAYMENT_METHODS.map((m) => (
            <Pressable key={m.key} onPress={() => setMethod(m.key)} style={[styles.option, method === m.key && styles.optionActive]}>
              <View style={[styles.radio, method === m.key && styles.radioActive]} />
              <Text style={styles.body}>{m.label}</Text>
            </Pressable>
          ))}
          <Text style={styles.muted}>You will see payment details and your order reference on the next step.</Text>
        </Section>

        <PrimaryButton
          title={quote ? `Place order · ${formatNAD(toCents(quote.total_amount))}` : 'Place order'}
          onPress={placeOrder}
          loading={placing}
          disabled={!method || !quote}
          style={{ marginTop: spacing.md }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function PaymentStage({ order, onDone }) {
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.refBox}>
          <Text style={styles.refLabel}>Order placed · Your payment reference</Text>
          <Text style={styles.refValue}>{order.reference}</Text>
          <Text style={styles.refAmount}>Amount to pay: {formatNAD(toCents(order.total_amount))}</Text>
        </View>
        <PaymentProofForm order={order} onSubmitted={onDone} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function DoneStage({ order, onTrack, onFinish }) {
  return (
    <View style={[styles.screen, { justifyContent: 'center', padding: spacing.xl }]}>
      <Text style={styles.doneIcon}>✓</Text>
      <Text style={styles.doneTitle}>Payment proof received</Text>
      <Text style={[styles.body, { textAlign: 'center', marginTop: spacing.sm }]}>
        Order {order.reference} is now <Text style={styles.strong}>Pending Payment Verification</Text>. We will notify you
        once payment is confirmed and our team starts shopping at Woermann Brock.
      </Text>
      <PrimaryButton title="Track my order" onPress={onTrack} style={{ marginTop: spacing.xl }} />
      <PrimaryButton variant="outline" title="Back to shop" onPress={onFinish} style={{ marginTop: spacing.md }} />
    </View>
  );
}

function Section({ title, children }) {
  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  sectionTitle: { fontSize: font.large, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  strong: { fontWeight: '700', color: colors.text, fontSize: font.body },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.muted, fontSize: font.small, marginTop: 2 },
  notes: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: spacing.sm, marginTop: spacing.md, minHeight: 60, textAlignVertical: 'top', fontSize: font.body },
  option: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 10,
    borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm, minHeight: 52,
  },
  optionActive: { borderColor: colors.primary, borderWidth: 2, backgroundColor: '#EEF7F3' },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.muted, marginRight: spacing.md },
  radioActive: { borderColor: colors.primary, backgroundColor: colors.primary },
  refBox: { backgroundColor: colors.primary, borderRadius: 14, padding: spacing.lg, marginBottom: spacing.lg, alignItems: 'center' },
  refLabel: { color: '#D8EFE6', fontSize: font.small },
  refValue: { color: '#fff', fontSize: 32, fontWeight: '800', letterSpacing: 1, marginVertical: spacing.xs },
  refAmount: { color: '#fff', fontSize: font.large, fontWeight: '600' },
  doneIcon: { fontSize: 56, color: colors.primary, textAlign: 'center' },
  doneTitle: { fontSize: font.title, fontWeight: '800', color: colors.text, textAlign: 'center', marginTop: spacing.sm },
});
