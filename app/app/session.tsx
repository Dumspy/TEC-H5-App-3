import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AssistantMarkdown } from '@/src/components/assistant-markdown';
import { PermissionDialog } from '@/src/components/permission-dialog';
import { ToolCard } from '@/src/components/tool-card';
import type { RunState } from '@/src/protocol/protocol';
import { useConnection, type ConnectionStatus } from '@/src/state/connection-context';

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  unpaired: 'Not paired',
  connecting: 'Connecting',
  authenticating: 'Authenticating',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  disconnected: 'Disconnected',
};

const RUN_STATE_LABELS: Record<RunState, string> = {
  idle: 'Pi is idle',
  running: 'Pi is running',
  'waiting-for-input': 'Pi is waiting for input',
};

export default function SessionScreen() {
  const router = useRouter();
  const connection = useConnection();
  const session = connection.session;
  const scrollRef = useRef<ScrollView>(null);
  const shouldFollowRef = useRef(true);
  const [draft, setDraft] = useState('');
  const [sendingMode, setSendingMode] = useState<'auto' | 'followUp'>();
  const [aborting, setAborting] = useState(false);
  const [interactionMessage, setInteractionMessage] = useState<{
    kind: 'info' | 'error';
    text: string;
  }>();

  const pairAgain = () => {
    connection.disconnect();
    router.replace('/');
  };

  const sendComment = async (mode: 'auto' | 'followUp') => {
    if (sendingMode) return;
    setSendingMode(mode);
    setInteractionMessage(undefined);
    try {
      const acknowledgement = await connection.sendComment(draft, mode);
      setDraft('');
      setInteractionMessage({
        kind: 'info',
        text: acknowledgement.message ?? (mode === 'followUp' ? 'Follow-up queued.' : 'Comment sent.'),
      });
    } catch (error) {
      setInteractionMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSendingMode(undefined);
    }
  };

  const abortRun = async () => {
    if (aborting) return;
    setAborting(true);
    setInteractionMessage(undefined);
    try {
      const acknowledgement = await connection.abortRun();
      setInteractionMessage({
        kind: 'info',
        text: acknowledgement.message ?? 'Stop requested.',
      });
    } catch (error) {
      setInteractionMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setAborting(false);
    }
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
    shouldFollowRef.current = distanceFromBottom < 80;
  };

  const visibleItems = session?.items.filter(
    (item) =>
      item.kind === 'tool' || item.message.text.length > 0 || item.message.status === 'streaming',
  );
  const activeDialog = session?.dialogs[0];

  const canSend =
    connection.status === 'connected' &&
    Boolean(session) &&
    !activeDialog &&
    draft.trim().length > 0;
  const isRunning = session?.runState === 'running';
  const canAbort = session?.runState !== 'idle';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Disconnect and pair again"
              hitSlop={8}
              onPress={pairAgain}
              style={({ pressed }) => [styles.headerPairButton, pressed && styles.pressedButton]}>
              <Text style={styles.headerPairIcon}>‹</Text>
              <Text style={styles.headerPairText}>Pair again</Text>
            </Pressable>
            <Text style={styles.eyebrow}>PI COMPANION</Text>
            <View style={styles.statusPill}>
              <View
                style={[
                  styles.statusDot,
                  connection.status === 'connected' ? styles.connectedDot : styles.inactiveDot,
                ]}
              />
              <Text style={styles.statusText}>{STATUS_LABELS[connection.status]}</Text>
            </View>
          </View>
          <Text style={styles.title} numberOfLines={1}>
            {session?.session.host ?? 'Active session'}
          </Text>
          {session ? (
            <Text style={styles.headerMeta}>
              {RUN_STATE_LABELS[session.runState]} · Session {session.session.id.slice(0, 8)}
            </Text>
          ) : null}
        </View>

      {(connection.status === 'disconnected' || connection.status === 'reconnecting') &&
      connection.error ? (
        <View
          style={
            connection.status === 'reconnecting' ? styles.reconnectingBanner : styles.errorBanner
          }>
          <Text
            accessibilityLiveRegion="polite"
            style={
              connection.status === 'reconnecting' ? styles.reconnectingText : styles.errorText
            }>
            {connection.error}
          </Text>
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        onScroll={handleScroll}
        scrollEventThrottle={100}
        onContentSizeChange={() => {
          if (shouldFollowRef.current) scrollRef.current?.scrollToEnd({ animated: false });
        }}>
        {session ? (
          <>
            {session.truncated ? (
              <Text style={styles.truncatedNotice}>Showing the newest part of this session.</Text>
            ) : null}

            <Text style={styles.sectionTitle}>CONVERSATION</Text>
            {visibleItems?.length ? (
              visibleItems.map((item) => {
                if (item.kind === 'tool') {
                  return <ToolCard key={`tool-${item.tool.toolCallId}`} tool={item.tool} />;
                }

                const message = item.message;
                return (
                  <View
                    key={`message-${message.id}`}
                    style={[
                      styles.messageCard,
                      message.role === 'user' ? styles.userMessage : styles.assistantMessage,
                    ]}>
                    <View style={styles.messageHeading}>
                      <Text style={styles.messageRole}>
                        {message.role === 'user' ? 'YOU' : 'PI'}
                      </Text>
                      {message.status === 'streaming' ? (
                        <Text style={styles.streamingLabel}>STREAMING</Text>
                      ) : null}
                    </View>
                    {message.text ? (
                      message.role === 'assistant' ? (
                        <AssistantMarkdown text={message.text} />
                      ) : (
                        <Text style={styles.messageText}>{message.text}</Text>
                      )
                    ) : (
                      <Text style={styles.streamingPlaceholder}>Waiting for response…</Text>
                    )}
                    {message.status === 'aborted' ? (
                      <Text style={styles.completionWarning}>Response aborted</Text>
                    ) : null}
                    {message.status === 'failed' ? (
                      <Text style={styles.completionWarning}>Response failed</Text>
                    ) : null}
                  </View>
                );
              })
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>Connected</Text>
                <Text style={styles.emptyText}>This Pi session does not have visible messages yet.</Text>
              </View>
            )}
          </>
        ) : (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>{STATUS_LABELS[connection.status]}</Text>
            <Text style={styles.emptyText}>
              {connection.status === 'unpaired'
                ? 'Scan a pairing code to connect to Pi.'
                : 'Waiting for the initial session snapshot…'}
            </Text>
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {connection.status === 'connected' && session ? (
          <>
            {activeDialog ? (
              <PermissionDialog
                key={activeDialog.dialogId}
                dialog={activeDialog}
                pendingCount={session.dialogs.length}
                onRespond={async (value) => {
                  await connection.respondToDialog(activeDialog.dialogId, value);
                }}
              />
            ) : null}
            {interactionMessage ? (
              <Text
                accessibilityLiveRegion="polite"
                style={interactionMessage.kind === 'error' ? styles.commandError : styles.commandInfo}>
                {interactionMessage.text}
              </Text>
            ) : null}
            <TextInput
              style={styles.composer}
              value={draft}
              onChangeText={setDraft}
              placeholder={
                activeDialog
                  ? 'Resolve Pi’s dialog to continue…'
                  : isRunning
                    ? 'Steer the current run…'
                    : 'Add a comment…'
              }
              placeholderTextColor="#7c8799"
              multiline
              maxLength={8192}
              editable={!sendingMode && !activeDialog}
              textAlignVertical="top"
              accessibilityLabel="Comment to Pi"
            />
            <View style={styles.composerActions}>
              {isRunning ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.followUpButton,
                    (!canSend || Boolean(sendingMode)) && styles.disabledButton,
                    pressed && canSend && !sendingMode && styles.pressedButton,
                  ]}
                  disabled={!canSend || Boolean(sendingMode)}
                  onPress={() => sendComment('followUp')}>
                  {sendingMode === 'followUp' ? (
                    <ActivityIndicator color="#116b58" />
                  ) : (
                    <Text style={styles.followUpButtonText}>Send after run</Text>
                  )}
                </Pressable>
              ) : null}
              <Pressable
                style={({ pressed }) => [
                  styles.sendButton,
                  (!canSend || Boolean(sendingMode)) && styles.disabledButton,
                  pressed && canSend && !sendingMode && styles.pressedButton,
                ]}
                disabled={!canSend || Boolean(sendingMode)}
                onPress={() => sendComment('auto')}>
                {sendingMode === 'auto' ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.sendButtonText}>{isRunning ? 'Steer now' : 'Send comment'}</Text>
                )}
              </Pressable>
            </View>
            {canAbort ? (
              <Pressable
                style={({ pressed }) => [
                  styles.stopButton,
                  aborting && styles.disabledButton,
                  pressed && !aborting && styles.pressedButton,
                ]}
                disabled={aborting}
                onPress={abortRun}>
                {aborting ? (
                  <ActivityIndicator color="#9d2430" />
                ) : (
                  <Text style={styles.stopButtonText}>Stop current run</Text>
                )}
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: '#f4f6fa' },
  header: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
    backgroundColor: '#ffffff',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#dce1ea',
  },
  headerTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerPairButton: {
    minWidth: 96,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 10,
  },
  headerPairIcon: { color: '#116b58', fontSize: 28, lineHeight: 30, fontWeight: '400' },
  headerPairText: { color: '#116b58', fontSize: 13, fontWeight: '700' },
  eyebrow: {
    flex: 1,
    color: '#68748a',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    textAlign: 'center',
  },
  title: { marginTop: 10, color: '#182033', fontSize: 23, fontWeight: '700' },
  headerMeta: { marginTop: 4, color: '#68748a', fontSize: 12 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 11,
    backgroundColor: '#edf1f6',
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  connectedDot: { backgroundColor: '#1a9a76' },
  inactiveDot: { backgroundColor: '#d18727' },
  statusText: { color: '#3c475b', fontSize: 12, fontWeight: '700' },
  errorBanner: { paddingHorizontal: 20, paddingVertical: 11, backgroundColor: '#fdebed' },
  errorText: { color: '#9d2430', fontSize: 13, lineHeight: 18 },
  reconnectingBanner: { paddingHorizontal: 20, paddingVertical: 11, backgroundColor: '#fff4dc' },
  reconnectingText: { color: '#8b5a17', fontSize: 13, lineHeight: 18 },
  content: { padding: 18, paddingBottom: 28, gap: 12 },
  truncatedNotice: { color: '#8b5a17', fontSize: 12, textAlign: 'center' },
  sectionTitle: { marginTop: 8, color: '#58647a', fontSize: 12, letterSpacing: 0.8, fontWeight: '800' },
  messageCard: { borderRadius: 15, padding: 15, borderWidth: StyleSheet.hairlineWidth },
  userMessage: { marginLeft: 26, backgroundColor: '#e6f5f0', borderColor: '#b9dfd3' },
  assistantMessage: { marginRight: 26, backgroundColor: '#ffffff', borderColor: '#dce1ea' },
  messageHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  messageRole: { color: '#68748a', fontSize: 10, letterSpacing: 1, fontWeight: '800' },
  streamingLabel: { color: '#116b58', fontSize: 9, letterSpacing: 0.8, fontWeight: '800' },
  messageText: { marginTop: 6, color: '#263146', fontSize: 15, lineHeight: 22 },
  streamingPlaceholder: { marginTop: 6, color: '#7c8799', fontSize: 14, fontStyle: 'italic' },
  completionWarning: { marginTop: 8, color: '#9d5a24', fontSize: 11, fontWeight: '700' },
  emptyCard: {
    marginTop: 60,
    alignItems: 'center',
    borderRadius: 18,
    padding: 26,
    backgroundColor: '#ffffff',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#dce1ea',
  },
  emptyTitle: { color: '#182033', fontSize: 20, fontWeight: '700' },
  emptyText: { marginTop: 8, color: '#68748a', fontSize: 14, lineHeight: 20, textAlign: 'center' },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    backgroundColor: '#ffffff',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#dce1ea',
  },
  commandInfo: { marginBottom: 8, color: '#116b58', fontSize: 12, fontWeight: '600' },
  commandError: { marginBottom: 8, color: '#9d2430', fontSize: 12, fontWeight: '600' },
  composer: {
    minHeight: 48,
    maxHeight: 96,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#cbd2de',
    backgroundColor: '#f8f9fb',
    color: '#182033',
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 15,
  },
  composerActions: { marginTop: 9, flexDirection: 'row', justifyContent: 'flex-end', gap: 9 },
  followUpButton: {
    minHeight: 42,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#9fcfc1',
    backgroundColor: '#f1faf7',
    paddingHorizontal: 12,
  },
  followUpButtonText: { color: '#116b58', fontSize: 14, fontWeight: '700' },
  sendButton: {
    minHeight: 42,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#116b58',
    paddingHorizontal: 12,
  },
  sendButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  stopButton: {
    minHeight: 42,
    marginTop: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e7b9bf',
    backgroundColor: '#fff5f6',
  },
  stopButtonText: { color: '#9d2430', fontSize: 14, fontWeight: '700' },
  disabledButton: { opacity: 0.45 },
  pressedButton: { opacity: 0.72 },
});
