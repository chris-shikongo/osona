import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api } from '../lib/api';
import PrimaryButton from '../components/PrimaryButton';
import StatusPill from '../components/StatusPill';
import { colors, font, formatNAD, spacing, toCents } from '../theme';

/**
 * Shopping  → tick items, pay at the till, photograph the receipt, enter its total → Dispatch
 * On the way → ask the customer for their 4-digit code → Confirm delivered
 */
export default function RiderOrderScreen({ route, navigation }) {
  const { orderId } = route.params;
  const [order, setOrder] = useState(null);
  const [error, setError] = useState(null);
  const [ticked, setTicked] = useState({});
  const [photo, setPhoto] = useState(null);
  const [amount, setAmount] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { order: o } = await api.riderOrder(orderId);
      setOrder(o);
      navigation.setOptions({ title: o.reference });
    } catch (e) {
      setError(e.message);
    }
  }, [orderId, navigation]);

  useEffect(() => { load(); }, [load]);

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera needed', 'Allow camera access to photograph the till receipt.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.6 });
    if (!result.canceled) setPhoto(result.assets[0]);
  };

  const amountValue = Number(amount.replace(',', '.'));
  const amountValid = amount.trim() !== '' && Number.isFinite(amountValue) && amountValue >= 0;

  const dispatch = () => {
    const missing = order.order_items.filter((i) => !ticked[i.sku]).length;
    Alert.alert(
      'Ready to deliver?',
      `Receipt total ${formatNAD(toCents(amountValue))}.`
        + (missing ? `\n\n${missing} item(s) are not ticked. Call the customer about anything the store did not have.` : '')
        + '\n\nThe customer will get their delivery code now.',
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Dispatch',
          onPress: async () => {
            setBusy(true);
            try {
              await api.riderDispatch(order.id, { photo, amount: amountValue });
              setPhoto(null);
              setAmount('');
              await load();
            } catch (e) {
              Alert.alert('Could not dispatch', e.message);
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  const confirm = async () => {
    setBusy(true);
    setCodeError(null);
    try {
      await api.riderConfirmDelivery(order.id, code);
      Alert.alert('Delivered', `${order.reference} is complete. Thank you!`, [{ text: 'OK', onPress: () => navigation.goBack() }]);
    } catch (e) {
      setCodeError(e.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (!order) {
    return (
      <View style={[styles.screen, styles.center]}>
        {error ? <Text style={styles.muted}>{error}</Text> : <ActivityIndicator color={colors.primary} />}
      </View>
    );
  }

  const shopping = order.order_status === 'accepted_shopping';
  const onRoad = order.order_status === 'out_for_delivery';
  const allTicked = order.order_items.every((i) => ticked[i.sku]);
  const mapsUrl = order.latitude
    ? `https://www.google.com/maps/search/?api=1&query=${order.latitude},${order.longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${order.delivery_address}, Osona, Namibia`)}`;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <StatusPill status={order.order_status} long />
          <Text style={styles.name}>{order.customer?.name}</Text>
          <Text style={styles.body}>{order.delivery_address}</Text>
          <Text style={styles.muted}>{order.village_zone}</Text>
          {order.customer_notes && <Text style={styles.note}>“{order.customer_notes}”</Text>}
          <View style={styles.btnRow}>
            <PrimaryButton title="Call" style={{ flex: 1 }} onPress={() => Linking.openURL(`tel:${order.customer?.phone}`)} />
            <PrimaryButton variant="outline" title={order.latitude ? 'Map (GPS pin)' : 'Map'} style={{ flex: 1 }} onPress={() => Linking.openURL(mapsUrl)} />
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Shopping list</Text>
          {order.order_items.map((i) => (
            <Pressable key={i.sku} style={styles.item} onPress={() => shopping && setTicked((t) => ({ ...t, [i.sku]: !t[i.sku] }))}>
              <View style={[styles.check, (ticked[i.sku] || !shopping) && styles.checkOn]}>
                {(ticked[i.sku] || !shopping) && <Text style={styles.checkMark}>✓</Text>}
              </View>
              <Text style={[styles.body, { flex: 1 }]}><Text style={styles.strong}>{i.quantity} ×</Text> {i.name}</Text>
              <Text style={styles.muted}>{formatNAD(toCents(i.unit_price))}</Text>
            </Pressable>
          ))}
          <Text style={[styles.muted, { marginTop: spacing.sm }]}>Estimated total: {formatNAD(toCents(order.goods_estimate))}</Text>
        </View>

        {shopping && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>After paying at the till</Text>
            <PrimaryButton variant="outline" title={photo ? 'Retake receipt photo' : 'Photograph the till receipt'} onPress={takePhoto} />
            {photo && <Image source={{ uri: photo.uri }} style={styles.preview} resizeMode="contain" />}
            <Text style={styles.label}>Receipt total (N$)</Text>
            <TextInput
              style={styles.input}
              value={amount}
              onChangeText={setAmount}
              placeholder="e.g. 81.47"
              keyboardType="decimal-pad"
              maxLength={10}
            />
            {amountValid && (
              <Text style={styles.muted}>
                Difference from estimate: {formatNAD(toCents(amountValue) - toCents(order.goods_estimate))}
              </Text>
            )}
            {!allTicked && <Text style={styles.warn}>Tick each item once it is in the basket. If the store is out of something, call the customer.</Text>}
            <PrimaryButton
              title="Dispatch: out for delivery"
              onPress={dispatch}
              loading={busy}
              disabled={!photo || !amountValid}
              style={{ marginTop: spacing.md }}
            />
          </View>
        )}

        {onRoad && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Hand over the groceries</Text>
            <Text style={styles.body}>Ask the customer for the 4-digit delivery code shown in their app.</Text>
            <TextInput
              style={[styles.input, styles.codeInput]}
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
              placeholder="••••"
              keyboardType="number-pad"
              maxLength={4}
            />
            {codeError && <Text style={styles.error}>{codeError}</Text>}
            <PrimaryButton title="Confirm delivered" onPress={confirm} loading={busy} disabled={code.length !== 4} />
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2, gap: spacing.md },
  card: { backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  name: { fontSize: font.title, fontWeight: '800', color: colors.text, marginTop: spacing.sm },
  sectionTitle: { fontSize: font.large, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  body: { fontSize: font.body, color: colors.text },
  strong: { fontWeight: '800' },
  muted: { fontSize: font.small, color: colors.muted, marginTop: 2 },
  note: { backgroundColor: colors.warningBg, color: colors.warningText, borderRadius: 8, padding: spacing.sm, marginTop: spacing.sm },
  btnRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  check: { width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  checkMark: { color: '#fff', fontWeight: '800' },
  preview: { height: 240, borderRadius: 8, marginTop: spacing.md, backgroundColor: colors.background },
  label: { fontSize: font.body, fontWeight: '600', color: colors.text, marginTop: spacing.md, marginBottom: spacing.xs },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: spacing.md,
    minHeight: 48, fontSize: font.large, backgroundColor: '#fff', color: colors.text,
  },
  codeInput: { textAlign: 'center', fontSize: 30, letterSpacing: 14, marginVertical: spacing.md },
  warn: { color: colors.warningText, fontSize: font.small, marginTop: spacing.sm },
  error: { color: colors.danger, fontSize: font.body, marginBottom: spacing.sm },
});
