import { useRouter } from 'expo-router';
import { useRef } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AssistantMarkdown } from '@/src/components/assistant-markdown';
import { ToolCard } from '@/src/components/tool-card';
import type { RunState } from '@/src/protocol/protocol';
import { useConnection, type ConnectionStatus } from '@/src/state/connection-context';

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  unpaired: 'Not paired',
  connecting: 'Connecting',
  authenticating: 'Authenticating',
  connected: 'Connected',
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

  const pairAgain = () => {
    connection.disconnect();
    router.replace('/');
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

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.eyebrow}>PI COMPANION</Text>
          <Text style={styles.title} numberOfLines={1}>
            {session?.session.name ?? session?.session.host ?? 'Active session'}
          </Text>
        </View>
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

      {connection.status === 'disconnected' && connection.error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{connection.error}</Text>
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
            <View style={styles.sessionCard}>
              <View style={styles.runStateRow}>
                <View
                  style={[
                    styles.runStateDot,
                    session.runState === 'idle' ? styles.idleDot : styles.runningDot,
                  ]}
                />
                <Text style={styles.cardLabel}>LIVE SESSION</Text>
              </View>
              <Text style={styles.cardValue}>{session.session.host}</Text>
              <Text style={styles.cardMeta}>
                {RUN_STATE_LABELS[session.runState]} · Session {session.session.id.slice(0, 8)}
              </Text>
            </View>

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
        <Pressable style={styles.pairButton} onPress={pairAgain}>
          <Text style={styles.pairButtonText}>Disconnect and pair again</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f4f6fa' },
  header: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#ffffff',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#dce1ea',
  },
  headerText: { flex: 1 },
  eyebrow: { color: '#68748a', fontSize: 10, fontWeight: '800', letterSpacing: 1.3 },
  title: { marginTop: 3, color: '#182033', fontSize: 21, fontWeight: '700' },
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
  content: { padding: 18, paddingBottom: 28, gap: 12 },
  sessionCard: { borderRadius: 16, padding: 17, backgroundColor: '#182033' },
  runStateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  runStateDot: { width: 8, height: 8, borderRadius: 4 },
  idleDot: { backgroundColor: '#7de2c3' },
  runningDot: { backgroundColor: '#f4bd62' },
  cardLabel: { color: '#7de2c3', fontSize: 10, letterSpacing: 1.2, fontWeight: '800' },
  cardValue: { marginTop: 8, color: '#ffffff', fontSize: 20, fontWeight: '700' },
  cardMeta: { marginTop: 6, color: '#b8c1d2', fontSize: 13 },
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
    padding: 16,
    backgroundColor: '#ffffff',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#dce1ea',
  },
  pairButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  pairButtonText: { color: '#9d2430', fontSize: 15, fontWeight: '700' },
});
