import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useCart } from '../context/CartContext';
import { useSession } from '../context/SessionContext';
import QuantityStepper from '../components/QuantityStepper';
import PriceBreakdown from '../components/PriceBreakdown';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, formatNAD, spacing, toCents } from '../theme';

export default function CartScreen({ navigation }) {
  const cart = useCart();
  const { profile } = useSession();
  const deliveryCents = profile?.zone ? toCents(profile.zone.delivery_fee) : null;

  if (cart.lines.length === 0) {
    return (
      <View style={[styles.screen, styles.center]}>
        <Text style={styles.emptyTitle}>Your cart is empty</Text>
        <PrimaryButton title="Browse products" onPress={() => navigation.navigate('Catalog')} style={{ marginTop: spacing.lg, alignSelf: 'stretch' }} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <FlatList
        data={cart.lines}
        keyExtractor={(l) => l.product.id}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: 120 }}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <View style={{ flex: 1, marginRight: spacing.md }}>
              <Text style={styles.name} numberOfLines={2}>{item.product.name}</Text>
              <Text style={styles.unit}>{formatNAD(toCents(item.product.price))} each</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <QuantityStepper quantity={item.quantity} onChange={(q) => cart.setQuantity(item.product, q)} />
              <Text style={styles.lineTotal}>{formatNAD(toCents(item.product.price) * item.quantity)}</Text>
            </View>
          </View>
        )}
        ListFooterComponent={
          <View style={{ marginTop: spacing.lg }}>
            <PriceBreakdown goodsCents={cart.goodsCents} deliveryCents={deliveryCents} zoneName={profile?.zone?.name} />
            <Pressable onPress={cart.clear} style={{ alignSelf: 'center', marginTop: spacing.lg }}>
              <Text style={styles.clear}>Empty cart</Text>
            </Pressable>
          </View>
        }
      />
      <View style={styles.footer}>
        <PrimaryButton title="Proceed to checkout" onPress={() => navigation.navigate('Checkout')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  emptyTitle: { fontSize: font.large, color: colors.muted, fontWeight: '600' },
  row: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 12,
    padding: spacing.md, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border,
  },
  name: { fontSize: font.body, color: colors.text, fontWeight: '600' },
  unit: { fontSize: font.small, color: colors.muted, marginTop: 2 },
  lineTotal: { fontSize: font.body, fontWeight: '700', color: colors.text, marginTop: spacing.xs },
  clear: { color: colors.danger, fontWeight: '600' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.lg, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
});
