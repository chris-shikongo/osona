import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api } from '../lib/api';
import PrimaryButton from './PrimaryButton';
import { PAYMENT_METHODS, colors, font, spacing } from '../theme';

/**
 * Payee details for the order's payment method, plus screenshot upload and/or
 * SMS reference. Used at checkout and again if a payment is rejected.
 */
export default function PaymentProofForm({ order, onSubmitted }) {
  const [info, setInfo] = useState(null);
  const [image, setImage] = useState(null);
  const [reference, setReference] = useState('');
  const [sending, setSending] = useState(false);
  const methodMeta = PAYMENT_METHODS.find((m) => m.key === order.payment_method);

  useEffect(() => {
    api.paymentInfo().then(({ paymentInfo }) => setInfo(paymentInfo)).catch(() => setInfo(null));
  }, []);

  const pickScreenshot = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.5,          // keeps uploads small on mobile data
      allowsEditing: false,
    });
    if (!result.canceled) setImage(result.assets[0]);
  };

  const submit = async () => {
    setSending(true);
    try {
      await api.uploadPaymentProof(order.id, { image, reference: reference.trim() });
      onSubmitted();
    } catch (e) {
      Alert.alert('Upload failed', e.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <View>
      <Text style={styles.sectionTitle}>Pay with {methodMeta?.label ?? 'your chosen method'}</Text>
      <View style={styles.card}>
        {!info ? <ActivityIndicator color={colors.primary} /> : methodMeta?.kind === 'eft' ? (
          <>
            <Detail label="Account name" value={info.payeeName} />
            <Detail label="Bank" value={info.eft.bankName} />
            <Detail label="Account number" value={info.eft.accountNumber} />
            <Detail label="Branch code" value={info.eft.branchCode} />
            <Detail label="Reference" value={order.reference} />
          </>
        ) : (
          <>
            <Detail label="Send eWallet to" value={info.ewalletNumber} />
            <Detail label="Recipient" value={info.payeeName} />
            <Detail label="Message / reference" value={order.reference} />
          </>
        )}
      </View>

      <Text style={styles.sectionTitle}>Send proof of payment</Text>
      <PrimaryButton variant="outline" title={image ? 'Change screenshot' : 'Upload payment screenshot'} onPress={pickScreenshot} />
      {image && <Image source={{ uri: image.uri }} style={styles.preview} resizeMode="contain" />}
      <Text style={styles.or}>— and / or —</Text>
      <TextInput
        style={styles.input}
        placeholder="SMS transaction reference (e.g. EW12345678)"
        value={reference}
        onChangeText={setReference}
        autoCapitalize="characters"
        maxLength={64}
      />
      <PrimaryButton
        title="Submit payment proof"
        onPress={submit}
        loading={sending}
        disabled={!image && !reference.trim()}
        style={{ marginTop: spacing.lg }}
      />
    </View>
  );
}

function Detail({ label, value }) {
  return (
    <View style={styles.detail}>
      <Text style={styles.muted}>{label}</Text>
      <Text selectable style={styles.detailValue}>{value || '—'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { fontSize: font.large, fontWeight: '700', color: colors.text, marginBottom: spacing.sm, marginTop: spacing.md },
  card: { backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  muted: { color: colors.muted, fontSize: font.small },
  detail: { paddingVertical: spacing.xs },
  detailValue: { fontSize: font.large, fontWeight: '700', color: colors.text },
  preview: { height: 220, marginTop: spacing.md, borderRadius: 10, backgroundColor: colors.surface },
  or: { color: colors.muted, fontSize: font.small, textAlign: 'center', marginVertical: spacing.sm },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: spacing.md,
    minHeight: 48, fontSize: font.body, backgroundColor: '#fff', color: colors.text,
  },
});
