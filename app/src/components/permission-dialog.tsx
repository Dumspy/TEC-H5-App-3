import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type {
  DialogOpenedPayload,
  DialogValue,
} from '@/src/protocol/protocol';

interface PermissionDialogProps {
  dialog: DialogOpenedPayload;
  pendingCount: number;
  onRespond: (value: DialogValue) => Promise<void>;
}

export function PermissionDialog({ dialog, pendingCount, onRespond }: PermissionDialogProps) {
  const [draft, setDraft] = useState(dialog.prefill ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const isTextDialog = dialog.kind === 'input' || dialog.kind === 'editor';

  const respond = async (value: DialogValue) => {
    if (submitting) return;
    setSubmitting(true);
    setError(undefined);
    try {
      await onRespond(value);
    } catch (responseError) {
      setError(responseError instanceof Error ? responseError.message : String(responseError));
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.card} accessibilityRole="summary">
      <View style={styles.headingRow}>
        <Text style={styles.eyebrow}>PI NEEDS YOUR INPUT</Text>
        {pendingCount > 1 ? (
          <Text style={styles.pendingCount}>{pendingCount} pending</Text>
        ) : null}
      </View>
      <ScrollView style={styles.promptScroll} nestedScrollEnabled>
        <Text style={styles.title}>{dialog.title}</Text>
        {dialog.message !== undefined ? <Text style={styles.message}>{dialog.message}</Text> : null}
      </ScrollView>

      {isTextDialog ? (
        <>
          <TextInput
            style={[styles.input, dialog.kind === 'editor' && styles.editor]}
            value={draft}
            onChangeText={setDraft}
            placeholder={dialog.placeholder}
            placeholderTextColor="#7c8799"
            editable={!submitting}
            multiline
            maxLength={8192}
            textAlignVertical="top"
            accessibilityLabel="Response to Pi dialog"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Submit dialog response"
            disabled={submitting}
            onPress={() => respond(draft)}
            style={({ pressed }) => [
              styles.primaryButton,
              submitting && styles.disabledButton,
              pressed && !submitting && styles.pressedButton,
            ]}>
            {submitting ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.primaryButtonText}>Submit response</Text>
            )}
          </Pressable>
        </>
      ) : (
        <View style={styles.optionList}>
          {dialog.options?.map((option, index) => (
            <Pressable
              key={`${index}-${String(option.value)}`}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              disabled={submitting}
              onPress={() => respond(option.value)}
              style={({ pressed }) => [
                styles.optionButton,
                submitting && styles.disabledButton,
                pressed && !submitting && styles.pressedButton,
              ]}>
              <Text style={styles.optionText}>{option.label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {error ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: 10,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#d7ad61',
    backgroundColor: '#fff9ec',
    padding: 14,
  },
  headingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { color: '#8b5a17', fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  pendingCount: { color: '#8b5a17', fontSize: 11, fontWeight: '700' },
  promptScroll: { maxHeight: 170, marginTop: 9 },
  title: { color: '#332718', fontSize: 14, lineHeight: 20, fontWeight: '600' },
  message: { marginTop: 8, color: '#57442d', fontSize: 14, lineHeight: 20 },
  optionList: { marginTop: 12, gap: 8 },
  optionButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#d7ad61',
    backgroundColor: '#ffffff',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  optionText: { color: '#68420d', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  input: {
    minHeight: 62,
    maxHeight: 120,
    marginTop: 12,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#d7ad61',
    backgroundColor: '#ffffff',
    color: '#182033',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  editor: { minHeight: 110 },
  primaryButton: {
    minHeight: 44,
    marginTop: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    backgroundColor: '#8b5a17',
  },
  primaryButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  error: { marginTop: 8, color: '#9d2430', fontSize: 12, lineHeight: 17 },
  disabledButton: { opacity: 0.5 },
  pressedButton: { opacity: 0.72 },
});
