import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Pressable, SectionList, StyleSheet, Switch, Text, View } from 'react-native';
import { api, PRIVACY_URL } from '../lib/api';
import { useSession } from '../context/SessionContext';
import StatusPill from '../components/StatusPill';
import { colors, font, spacing } from '../theme';

const REFRESH_MS = 30_000;

export default function RiderHomeScreen({ navigation }) {
  const { rider, setRider, signOut } = useSession();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [switching, setSwitching] = useState(false);

  const load = useCallback(async () => {
    try {
      const [{ orders: list }, { rider: me }] = await Promise.all([api.riderOrders(), api.riderMe()]);
      setOrders(list);
      setRider(me);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [setRider]);

  useEffect(() => {
    const unsub = navigation.addListener('focus', load);
    const t = setInterval(load, REFRESH_MS);
    return () => { unsub(); clearInterval(t); };
  }, [navigation, load]);

  const onShift = rider?.status !== 'offline';
  const toggleShift = async (value) => {
    setSwitching(true);
    try {
      const { rider: me } = await api.riderSetStatus(value ? 'available' : 'offline');
      setRider(me);
    } catch (e) {
      Alert.alert('Could not change status', e.message);
    } finally {
      setSwitching(false);
    }
  };

  const sections = [
    { title: 'To shop', data: orders.filter((o) => o.order_status === 'accepted_shopping') },
    { title: 'On the way', data: orders.filter((o) => o.order_status === 'out_for_delivery') },
  ].filter((s) => s.data.length);

  return (
    <View style={styles.screen}>
      <View style={styles.shift}>
        <View style={{ flex: 1 }}>
          <Text style={styles.hello}>Hi {rider?.name?.split(' ')[0]}</Text>
          <Text style={styles.muted}>
            {rider?.status === 'on_delivery' ? 'On delivery' : onShift ? 'On shift: the store can assign you orders' : 'Off shift: you will not get new orders'}
          </Text>
        </View>
        <Switch
          value={onShift}
          onValueChange={toggleShift}
          disabled={switching}
          trackColor={{ true: colors.primary }}
          accessibilityLabel="On shift"
        />
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: spacing.lg }}
        refreshing={loading}
        onRefresh={load}
        renderSectionHeader={({ section }) => <Text style={styles.sectionTitle}>{section.title}</Text>}
        renderItem={({ item }) => (
          <Pressable style={styles.row} onPress={() => navigation.navigate('RiderOrder', { orderId: item.id })}>
            <View style={{ flex: 1 }}>
              <Text style={styles.ref}>{item.reference}</Text>
              <Text style={styles.body}>{item.customer?.name} · {item.village_zone}</Text>
              <Text style={styles.muted} numberOfLines={1}>{item.delivery_address}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: spacing.xs }}>
              <StatusPill status={item.order_status} />
              <Text style={styles.muted}>{item.item_count} items</Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={!loading && (
          <Text style={styles.empty}>{error ?? (onShift ? 'No orders assigned yet. New orders appear here and as a notification.' : 'You are off shift.')}</Text>
        )}
        ListFooterComponent={
          <View style={styles.footer}>
            <Pressable onPress={signOut} hitSlop={8}>
              <Text style={styles.signOut}>Sign out</Text>
            </Pressable>
            <Pressable onPress={() => Linking.openURL(PRIVACY_URL)} hitSlop={8} accessibilityRole="link">
              <Text style={styles.footerLink}>Privacy notice</Text>
            </Pressable>
            <Text style={styles.footerNote}>To close your rider account, ask the Osona Delivery team.</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  shift: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, padding: spacing.lg,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  hello: { fontSize: font.large, fontWeight: '800', color: colors.text },
  sectionTitle: { fontSize: font.small, fontWeight: '700', color: colors.muted, textTransform: 'uppercase', marginTop: spacing.md, marginBottom: spacing.sm },
  row: {
    flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg,
    marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border,
  },
  ref: { fontSize: font.large, fontWeight: '800', color: colors.text },
  body: { fontSize: font.body, color: colors.text, marginTop: 2 },
  muted: { fontSize: font.small, color: colors.muted, marginTop: 2 },
  empty: { textAlign: 'center', color: colors.muted, marginTop: 40, fontSize: font.body, paddingHorizontal: spacing.xl },
  signOut: { color: colors.danger, fontWeight: '600' },
  footer: { alignItems: 'center', gap: spacing.lg, marginTop: spacing.xl, marginBottom: spacing.lg },
  footerLink: { color: colors.muted, fontWeight: '600', textDecorationLine: 'underline' },
  footerNote: { color: colors.muted, fontSize: font.small, textAlign: 'center' },
});
