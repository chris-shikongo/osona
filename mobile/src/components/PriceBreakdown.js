import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, font, formatNAD, spacing } from '../theme';

export default function PriceBreakdown({ goodsCents, deliveryCents, zoneName, showDisclaimer = true }) {
  const totalCents = goodsCents + (deliveryCents ?? 0);
  return (
    <View style={styles.card}>
      <Row label="Estimated goods total" value={formatNAD(goodsCents)} />
      <Row
        label={`Scooter delivery fee${zoneName ? ` (${zoneName})` : ''}`}
        value={deliveryCents == null ? '—' : formatNAD(deliveryCents)}
      />
      <View style={styles.divider} />
      <Row label="Total order estimate" value={formatNAD(totalCents)} strong />
      {showDisclaimer && (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            Prices are estimates based on standard Woermann Brock shelf prices. Your final goods total will match the
            store cash receipt, which our rider photographs and shares with you on delivery.
          </Text>
        </View>
      )}
    </View>
  );
}

function Row({ label, value, strong }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.label, strong && styles.strong]} numberOfLines={2}>{label}</Text>
      <Text style={[styles.value, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 12, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing.xs },
  label: { color: colors.muted, fontSize: font.body, flex: 1, paddingRight: spacing.sm },
  value: { color: colors.text, fontSize: font.body, fontWeight: '600' },
  strong: { color: colors.text, fontSize: font.large, fontWeight: '800' },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.sm },
  notice: { marginTop: spacing.md, backgroundColor: colors.warningBg, borderRadius: 8, padding: spacing.md },
  noticeText: { color: colors.warningText, fontSize: font.small, lineHeight: 18 },
});
