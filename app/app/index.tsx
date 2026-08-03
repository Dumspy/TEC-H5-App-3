import { CameraView, useCameraPermissions } from 'expo-camera';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { parsePairingPayload } from '@/src/features/pairing/pairing-payload';
import { useConnection } from '@/src/state/connection-context';

export default function PairScreen() {
  const router = useRouter();
  const { connect, disconnect } = useConnection();
  const [permission, requestPermission] = useCameraPermissions();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualValue, setManualValue] = useState('');
  const [error, setError] = useState<string>();
  const pairingLock = useRef(false);

  useFocusEffect(
    useCallback(() => {
      pairingLock.current = false;
    }, []),
  );

  const pair = (value: string) => {
    if (pairingLock.current) return;
    pairingLock.current = true;

    try {
      const pairing = parsePairingPayload(value);
      setError(undefined);
      setScannerOpen(false);
      disconnect();
      connect(pairing);
      router.push('/session');
    } catch (pairingError) {
      pairingLock.current = false;
      setScannerOpen(false);
      setError(pairingError instanceof Error ? pairingError.message : String(pairingError));
    }
  };

  const openScanner = async () => {
    setError(undefined);
    if (!permission) return;
    if (permission.granted) {
      setScannerOpen(true);
      return;
    }

    const result = await requestPermission();
    if (result.granted) setScannerOpen(true);
    else setError('Camera access is required to scan the terminal QR code.');
  };

  if (scannerOpen && permission?.granted) {
    return (
      <View style={styles.scannerScreen}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => pair(data)}
          onMountError={({ message }) => {
            setScannerOpen(false);
            setError(`The camera could not start: ${message}`);
          }}
        />
        <SafeAreaView style={styles.scannerOverlay}>
          <Text style={styles.scannerTitle}>Scan the QR code shown by /companion</Text>
          <View style={styles.scanFrame} />
          <Pressable style={styles.secondaryButton} onPress={() => setScannerOpen(false)}>
            <Text style={styles.secondaryButtonText}>Cancel</Text>
          </Pressable>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.brandMark}>
            <Text style={styles.brandGlyph}>π</Text>
          </View>
          <Text style={styles.title}>Pi Companion</Text>
          <Text style={styles.subtitle}>
            Follow one active Pi session from your phone over your trusted LAN or Tailscale network.
          </Text>

          <View style={styles.stepsCard}>
            <Text style={styles.step}>1. Run /companion in Pi.</Text>
            <Text style={styles.step}>2. Scan the QR code displayed in the terminal.</Text>
            <Text style={styles.step}>3. Keep Pi running while the controller is connected.</Text>
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Pressable
            style={[styles.primaryButton, !permission && styles.disabledButton]}
            disabled={!permission}
            onPress={openScanner}>
            <Text style={styles.primaryButtonText}>
              {permission ? 'Scan pairing QR code' : 'Checking camera access…'}
            </Text>
          </Pressable>

          {permission && !permission.granted && !permission.canAskAgain ? (
            <Pressable style={styles.linkButton} onPress={() => Linking.openSettings()}>
              <Text style={styles.linkText}>Open Settings to allow camera access</Text>
            </Pressable>
          ) : null}

          <View style={styles.dividerRow}>
            <View style={styles.divider} />
            <Text style={styles.dividerText}>or enter manually</Text>
            <View style={styles.divider} />
          </View>

          <TextInput
            style={styles.input}
            value={manualValue}
            onChangeText={setManualValue}
            placeholder="pi-companion://pair?…"
            placeholderTextColor="#7c8799"
            autoCapitalize="none"
            autoCorrect={false}
            multiline
          />
          <Pressable style={styles.manualButton} onPress={() => pair(manualValue)}>
            <Text style={styles.manualButtonText}>Connect with pairing value</Text>
          </Pressable>

          <Text style={styles.warning}>
            Raw LAN connections use plaintext ws://. Prefer Tailscale when the Wi-Fi network is not fully trusted.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: '#f4f6fa' },
  content: { padding: 24, paddingTop: 42, paddingBottom: 40 },
  brandMark: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#182033',
  },
  brandGlyph: { color: '#7de2c3', fontSize: 40, fontWeight: '600' },
  title: { marginTop: 20, textAlign: 'center', color: '#182033', fontSize: 32, fontWeight: '700' },
  subtitle: { marginTop: 10, textAlign: 'center', color: '#58647a', fontSize: 16, lineHeight: 23 },
  stepsCard: {
    marginTop: 28,
    borderRadius: 18,
    padding: 18,
    gap: 10,
    backgroundColor: '#ffffff',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#dce1ea',
  },
  step: { color: '#303b50', fontSize: 15, lineHeight: 21 },
  error: {
    marginTop: 16,
    borderRadius: 12,
    padding: 12,
    color: '#9d2430',
    backgroundColor: '#fdebed',
    fontSize: 14,
    lineHeight: 20,
  },
  primaryButton: {
    marginTop: 20,
    minHeight: 54,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#116b58',
    paddingHorizontal: 18,
  },
  disabledButton: { opacity: 0.55 },
  primaryButtonText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  linkButton: { alignItems: 'center', padding: 12 },
  linkText: { color: '#116b58', fontWeight: '600' },
  dividerRow: { marginVertical: 22, flexDirection: 'row', alignItems: 'center', gap: 10 },
  divider: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: '#cbd2de' },
  dividerText: { color: '#6b7588', fontSize: 13 },
  input: {
    minHeight: 82,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#cbd2de',
    backgroundColor: '#ffffff',
    color: '#182033',
    padding: 14,
    fontSize: 14,
    textAlignVertical: 'top',
  },
  manualButton: { alignItems: 'center', padding: 16 },
  manualButtonText: { color: '#116b58', fontSize: 15, fontWeight: '700' },
  warning: { marginTop: 10, color: '#8b5a17', fontSize: 12, lineHeight: 18, textAlign: 'center' },
  scannerScreen: { flex: 1, backgroundColor: '#000000' },
  scannerOverlay: { flex: 1, alignItems: 'center', justifyContent: 'space-between', padding: 24 },
  scannerTitle: {
    marginTop: 28,
    color: '#ffffff',
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    textAlign: 'center',
    textShadowColor: '#000000',
    textShadowRadius: 8,
  },
  scanFrame: { width: 270, height: 270, borderRadius: 24, borderWidth: 3, borderColor: '#7de2c3' },
  secondaryButton: {
    minWidth: 140,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 22,
    alignItems: 'center',
    backgroundColor: 'rgba(24, 32, 51, 0.88)',
  },
  secondaryButtonText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
});
