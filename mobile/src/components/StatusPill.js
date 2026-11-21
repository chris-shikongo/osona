import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { ORDER_STATUS } from '../theme';

export default function StatusPill({ status, long = false }) {
  const s = ORDER_STATUS[status] ?? { label: status, short: status, bg: '#EEF0EF', fg: '#4B5551' };
  return <Text style={[styles.pill, { backgroundColor: s.bg, color: s.fg }]}>{long ? s.label : s.short}</Text>;
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, fontSize: 12, fontWeight: '700', overflow: 'hidden' },
});
