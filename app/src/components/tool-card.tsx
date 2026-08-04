import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  canExpandToolCard,
  toggleToolCardExpanded,
  visibleToolCardText,
} from '@/src/components/tool-card-state';
import type { ToolStatus } from '@/src/protocol/protocol';
import type { ConversationTool } from '@/src/state/session-state';

const STATUS_LABELS: Record<ToolStatus, string> = {
  running: 'RUNNING',
  succeeded: 'SUCCEEDED',
  failed: 'FAILED',
};

const COLLAPSED_SUMMARY_LINES = 2;

export function ToolCard({ tool }: { tool: ConversationTool }) {
  const [expanded, setExpanded] = useState(false);
  const [summaryIsTruncated, setSummaryIsTruncated] = useState(false);
  const statusLabel = STATUS_LABELS[tool.status];
  const canExpand = canExpandToolCard(tool.detail, summaryIsTruncated);
  const visibleText = visibleToolCardText(tool.summary, tool.detail, canExpand, expanded);
  const statusStyle =
    tool.status === 'running'
      ? styles.runningDot
      : tool.status === 'succeeded'
        ? styles.succeededDot
        : styles.failedDot;

  const content = (
    <>
      <View style={styles.heading}>
        <View style={styles.titleRow}>
          <View style={[styles.statusDot, statusStyle]} />
          <Text style={styles.title} numberOfLines={1}>
            {tool.title}
          </Text>
        </View>
        <Text style={styles.status}>{statusLabel}</Text>
      </View>
      {tool.summary ? (
        <View style={styles.summaryContainer}>
          <Text
            style={styles.summary}
            numberOfLines={expanded ? undefined : COLLAPSED_SUMMARY_LINES}
            ellipsizeMode="tail">
            {visibleText}
          </Text>
          {tool.detail ? (
            <Text
              style={[styles.summary, styles.summaryMeasurement]}
              onTextLayout={({ nativeEvent }) => {
                const isTruncated = nativeEvent.lines.length > COLLAPSED_SUMMARY_LINES;
                setSummaryIsTruncated(isTruncated);
                if (!isTruncated) setExpanded(false);
              }}
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              pointerEvents="none">
              {tool.summary}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );

  if (!canExpand) {
    return (
      <View style={styles.card} accessibilityLabel={`${tool.title}, ${statusLabel}`}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressedCard]}
      onPress={() => setExpanded((current) => toggleToolCardExpanded(canExpand, current))}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={`${tool.title}, ${statusLabel}. ${expanded ? 'Collapse full details' : 'Expand full details'}`}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    backgroundColor: '#edf1f6',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#d4dae4',
  },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  runningDot: { backgroundColor: '#d18727' },
  succeededDot: { backgroundColor: '#1a9a76' },
  failedDot: { backgroundColor: '#c03643' },
  title: { flex: 1, color: '#263146', fontSize: 13, fontWeight: '700' },
  status: { color: '#68748a', fontSize: 9, letterSpacing: 0.7, fontWeight: '800' },
  summaryContainer: { marginTop: 5 },
  summary: { color: '#58647a', fontSize: 12, lineHeight: 17 },
  summaryMeasurement: {
    position: 'absolute',
    top: 0,
    right: 0,
    left: 0,
    opacity: 0,
  },
  pressedCard: { opacity: 0.82 },
});
