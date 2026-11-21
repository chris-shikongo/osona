import React, { useEffect, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import * as Location from 'expo-location';
import { supabase } from '../lib/supabase';
import { PRIVACY_URL } from '../lib/api';
import { useSession } from '../context/SessionContext';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, formatNAD, spacing, toCents } from '../theme';

const RESEND_SECONDS = 60;

// Accepts 081 234 5678, 81 234 5678, 264812345678 or +264812345678.
export function normalizeNamibianPhone(input) {
  const digits = input.replace(/\D/g, '');
  let local = digits;
  if (local.startsWith('264')) local = local.slice(3);
  if (local.startsWith('0')) local = local.slice(1);
  return /^[0-9]{8,9}$/.test(local) ? `+264${local}` : null;
}

/**
 * Three-step flow on one screen:
 *   1. phone  – enter mobile number, receive SMS OTP
 *   2. otp    – verify 6-digit code (Supabase Auth creates/loads the account)
 *   3. details – first-time users capture name, plot/street, zone and optional GPS pin
 */
export default function LoginScreen() {
  const { session, profile, refreshProfile } = useSession();
  const [step, setStep] = useState('phone');
  const [phoneInput, setPhoneInput] = useState('');
  const [phone, setPhone] = useState(null);
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);

  // Signed in but no profile yet → registration details.
  useEffect(() => {
    if (session && !profile) setStep('details');
  }, [session, profile]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendCode = async () => {
    const normalized = normalizeNamibianPhone(phoneInput);
    if (!normalized) {
      Alert.alert('Check your number', 'Enter a Namibian mobile number, e.g. 081 234 5678.');
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ phone: normalized });
    setBusy(false);
    if (error) {
      Alert.alert('Could not send code', error.message);
      return;
    }
    setPhone(normalized);
    setCode('');
    setCooldown(RESEND_SECONDS);
    setStep('otp');
  };

  const verifyCode = async () => {
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ phone, token: code, type: 'sms' });
    setBusy(false);
    if (error) Alert.alert('Incorrect code', 'Please check the SMS and try again.');
    // On success SessionContext picks up the session; the effect above moves to "details" if needed.
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.brand}>Osona Delivery</Text>
        <Text style={styles.tagline}>Woermann Brock groceries, delivered to your door by scooter.</Text>

        {step === 'phone' && (
          <View style={styles.card}>
            <Text style={styles.label}>Mobile number</Text>
            <View style={styles.phoneRow}>
              <Text style={styles.prefix}>+264</Text>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="81 234 5678"
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                value={phoneInput}
                onChangeText={setPhoneInput}
                maxLength={16}
              />
            </View>
            <Text style={styles.hint}>We will SMS you a 6-digit code to confirm your number.</Text>
            <PrimaryButton title="Send code" onPress={sendCode} loading={busy} disabled={!phoneInput} />
          </View>
        )}

        {step === 'otp' && (
          <View style={styles.card}>
            <Text style={styles.label}>Enter the code sent to {phone}</Text>
            <TextInput
              style={[styles.input, styles.otp]}
              placeholder="••••••"
              keyboardType="number-pad"
              autoComplete="sms-otp"
              textContentType="oneTimeCode"
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
              maxLength={6}
              autoFocus
            />
            <PrimaryButton title="Verify & continue" onPress={verifyCode} loading={busy} disabled={code.length !== 6} />
            <View style={styles.linksRow}>
              <Pressable onPress={() => setStep('phone')}>
                <Text style={styles.link}>Change number</Text>
              </Pressable>
              <Pressable onPress={sendCode} disabled={cooldown > 0}>
                <Text style={[styles.link, cooldown > 0 && { color: colors.muted }]}>
                  {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        {step === 'details' && session && (
          <RegistrationDetails userId={session.user.id} authPhone={session.user.phone} onSaved={refreshProfile} />
        )}

        <Pressable onPress={() => Linking.openURL(PRIVACY_URL)} style={styles.privacy} accessibilityRole="link">
          <Text style={styles.privacyText}>How we use your information: <Text style={styles.link}>Privacy notice</Text></Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function RegistrationDetails({ userId, authPhone, onSaved }) {
  const [zones, setZones] = useState([]);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [zone, setZone] = useState(null);
  const [coords, setCoords] = useState(null);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase
      .from('delivery_zones')
      .select('code, name, delivery_fee')
      .eq('active', true)
      .order('sort_order')
      .then(({ data }) => setZones(data ?? []));
  }, []);

  const dropPin = async () => {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Location not shared', 'You can still order — the rider will use your plot number.');
      return;
    }
    setLocating(true);
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
    } catch {
      Alert.alert('Location unavailable', 'Move outside or try again in a moment.');
    } finally {
      setLocating(false);
    }
  };

  const save = async () => {
    setSaving(true);
    const { error } = await supabase.from('users').insert({
      id: userId,
      phone: `+${authPhone.replace(/^\+/, '')}`,
      name: name.trim(),
      address: address.trim(),
      village_zone: zone,
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
    });
    setSaving(false);
    if (error) {
      Alert.alert('Could not save', error.message);
      return;
    }
    onSaved();
  };

  const valid = name.trim().length >= 2 && address.trim().length >= 3 && zone;

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>Your delivery details</Text>

      <Text style={styles.label}>Full name</Text>
      <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="e.g. Maria Shikongo" maxLength={80} autoComplete="name" />

      <Text style={styles.label}>Street / Plot number</Text>
      <TextInput style={styles.input} value={address} onChangeText={setAddress} placeholder="e.g. Plot 214, Omuramba Street" maxLength={160} />

      <Text style={styles.label}>Area of Osona Village</Text>
      {zones.map((z) => (
        <Pressable key={z.code} onPress={() => setZone(z.code)} style={[styles.zone, zone === z.code && styles.zoneActive]}>
          <Text style={[styles.zoneName, zone === z.code && { color: colors.primary }]}>{z.name}</Text>
          <Text style={styles.zoneFee}>Delivery {formatNAD(toCents(z.delivery_fee))}</Text>
        </Pressable>
      ))}

      <PrimaryButton
        variant="outline"
        title={coords ? 'Location pinned ✓  (tap to update)' : 'Pin my location (optional)'}
        onPress={dropPin}
        loading={locating}
        style={{ marginTop: spacing.md }}
      />

      <PrimaryButton title="Save & start shopping" onPress={save} loading={saving} disabled={!valid} style={{ marginTop: spacing.md }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.background },
  brand: { fontSize: 30, fontWeight: '800', color: colors.primary, textAlign: 'center' },
  tagline: { fontSize: font.body, color: colors.muted, textAlign: 'center', marginTop: spacing.xs, marginBottom: spacing.xl },
  card: { backgroundColor: colors.surface, borderRadius: 14, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  sectionTitle: { fontSize: font.large, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  label: { fontSize: font.body, fontWeight: '600', color: colors.text, marginTop: spacing.md, marginBottom: spacing.xs },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: spacing.md,
    minHeight: 48, fontSize: font.large, color: colors.text, backgroundColor: '#fff',
  },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  prefix: { fontSize: font.large, fontWeight: '700', color: colors.text },
  otp: { textAlign: 'center', letterSpacing: 10, fontSize: 26, marginBottom: spacing.lg },
  hint: { fontSize: font.small, color: colors.muted, marginVertical: spacing.md },
  linksRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.lg },
  link: { color: colors.primary, fontWeight: '600', fontSize: font.body },
  privacy: { marginTop: spacing.xl, alignSelf: 'center' },
  privacyText: { fontSize: font.small, color: colors.muted, textAlign: 'center' },
  zone: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: spacing.md, marginBottom: spacing.sm },
  zoneActive: { borderColor: colors.primary, borderWidth: 2, backgroundColor: '#EEF7F3' },
  zoneName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  zoneFee: { fontSize: font.small, color: colors.muted, marginTop: 2 },
});
