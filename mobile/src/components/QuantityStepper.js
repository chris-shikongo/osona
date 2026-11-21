import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, font } from '../theme';

export default function QuantityStepper({ quantity, onChange, max = 50 }) {
  if (quantity === 0) {
    return (
      <Pressable accessibilityLabel="Add to cart" style={styles.add} onPress={() => onChange(1)}>
        <Text style={styles.addText}>Add</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.row}>
      <Pressable accessibilityLabel="Decrease quantity" style={styles.btn} onPress={() => onChange(quantity - 1)} hitSlop={6}>
        <Text style={styles.sign}>−</Text>
      </Pressable>
      <Text style={styles.qty}>{quantity}</Text>
      <Pressable
        accessibilityLabel="Increase quantity"
        style={[styles.btn, quantity >= max && { opacity: 0.4 }]}
        disabled={quantity >= max}
        onPress={() => onChange(quantity + 1)}
        hitSlop={6}
      >
        <Text style={styles.sign}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  add: { borderWidth: 1.5, borderColor: colors.primary, borderRadius: 8, paddingVertical: 6, paddingHorizontal: 16 },
  addText: { color: colors.primary, fontWeight: '700', fontSize: font.body },
  row: { flexDirection: 'row', alignItems: 'center' },
  btn: { width: 34, height: 34, borderRadius: 8, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  sign: { color: '#fff', fontSize: 20, fontWeight: '700', lineHeight: 22 },
  qty: { minWidth: 32, textAlign: 'center', fontSize: font.large, fontWeight: '700', color: colors.text },
});
