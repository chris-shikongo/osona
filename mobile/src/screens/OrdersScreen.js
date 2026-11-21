import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, PRIVACY_URL } from '../lib/api';
import { useSession } from '../context/SessionContext';
import StatusPill from '../components/StatusPill';
import { colors, font, formatDateTime, formatNAD, spacing, toCents } from '../theme';

export default function OrdersScreen({ navigation }) {
  const { signOut } = useSession();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setOrders((await api.myOrders()).orders);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => navigation.addListener('focus', load), [navigation, load]);

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={{ padding: spacing.lg }}
      data={orders}
      keyExtractor={(o) => o.id}
      refreshing={loading}
      onRefresh={load}
      ListEmptyComponent={!loading && <Text style={styles.empty}>{error ?? 'You have not placed any orders yet.'}</Text>}
      renderItem={({ item }) => (
        <Pressable style={styles.row} onPress={() => navigation.navigate('OrderTracking', { orderId: item.id })}>
          <View style={{ flex: 1 }}>
            <Text style={styles.ref}>{item.reference}</Text>
            <Text style={styles.muted}>{formatDateTime(item.created_at)} · {item.item_count} item{item.item_count === 1 ? '' : 's'}</Text>
            <View style={{ marginTop: spacing.xs }}><StatusPill status={item.order_status} /></View>
          </View>
          <Text style={styles.total}>{formatNAD(toCents(item.total_amount))}</Text>
        </Pressable>
      )}
      ListFooterComponent={
        <View style={styles.footer}>
          <Pressable onPress={signOut} hitSlop={8}>
            <Text style={styles.signOut}>Sign out</Text>
          </Pressable>
          <Pressable onPress={() => Linking.openURL(PRIVACY_URL)} hitSlop={8} accessibilityRole="link">
            <Text style={styles.footerLink}>Privacy notice</Text>
          </Pressable>
          <Pressable onPress={() => navigation.navigate('DeleteAccount')} hitSlop={8}>
            <Text style={styles.footerLink}>Delete my account</Text>
          </Pressable>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  row: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 12,
    padding: spacing.lg, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border,
  },
  ref: { fontSize: font.large, fontWeight: '800', color: colors.text },
  muted: { fontSize: font.small, color: colors.muted, marginTop: 2 },
  total: { fontSize: font.body, fontWeight: '700', color: colors.text },
  empty: { textAlign: 'center', color: colors.muted, marginTop: 40, fontSize: font.body },
  signOut: { color: colors.danger, fontWeight: '600' },
  footer: { alignItems: 'center', gap: spacing.lg, marginTop: spacing.xl, marginBottom: spacing.lg },
  footerLink: { color: colors.muted, fontWeight: '600', textDecorationLine: 'underline' },
});
