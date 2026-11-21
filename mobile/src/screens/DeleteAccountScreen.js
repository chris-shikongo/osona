import React, { useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, PRIVACY_URL } from '../lib/api';
import { useSession } from '../context/SessionContext';
import { useCart } from '../context/CartContext';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, spacing } from '../theme';

/**
 * Lets a customer delete their own account (Google Play requirement and the
 * privacy notice's "Delete your account" right). The backend refuses while an
 * order is still open, and keeps order amounts as financial records.
 */
export default function DeleteAccountScreen() {
  const { endDeletedSession } = useSession();
  const cart = useCart();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const confirmed = typed.trim().toUpperCase() === 'DELETE';

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount();
      cart.clear();
      Alert.alert('Account deleted', 'Your Osona Delivery account has been deleted. Thank you for shopping with us.');
      await endDeletedSession();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <Text style={styles.title}>What happens</Text>
        <Text style={styles.body}>
          <Text style={styles.bold}>Deleted straight away: </Text>
          your name, phone number, address, map pin, payment screenshots and till receipt photos.
          Your address, notes and payment reference are also removed from your past orders.
        </Text>
        <Text style={styles.body}>
          <Text style={styles.bold}>Kept: </Text>
          the amounts, items and dates of past orders, no longer linked to you, because the law requires us to keep financial records.
        </Text>
        <Text style={styles.body}>
          If an order is still on its way, wait until it is delivered or cancelled. You can sign up again later with the same number.
        </Text>
        <Pressable onPress={() => Linking.openURL(PRIVACY_URL)} accessibilityRole="link">
          <Text style={styles.link}>Read the privacy notice</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Type DELETE to confirm</Text>
        <TextInput
          style={styles.input}
          value={typed}
          onChangeText={setTyped}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="DELETE"
        />
        {error && <Text style={styles.error}>{error}</Text>}
        <PrimaryButton title="Delete my account" onPress={remove} loading={busy} disabled={!confirmed} style={{ backgroundColor: colors.danger }} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  card: {
    backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg, marginBottom: spacing.lg,
    borderWidth: 1, borderColor: colors.border,
  },
  title: { fontSize: font.large, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  body: { fontSize: font.body, color: colors.text, marginBottom: spacing.md, lineHeight: 21 },
  bold: { fontWeight: '700' },
  link: { color: colors.primary, fontWeight: '600', fontSize: font.body },
  label: { fontSize: font.body, fontWeight: '600', color: colors.text, marginBottom: spacing.xs },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: spacing.md,
    minHeight: 48, fontSize: font.large, color: colors.text, backgroundColor: '#fff', marginBottom: spacing.md,
  },
  error: { color: colors.danger, fontSize: font.body, marginBottom: spacing.md },
});
