import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Markdown, { MarkdownIt } from 'react-native-markdown-display';

import { isSafeMarkdownLink } from '@/src/features/session/markdown-policy';

const markdownParser = MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
}).disable(['image']);

export const AssistantMarkdown = memo(function AssistantMarkdown({ text }: { text: string }) {
  return (
    <View style={styles.container}>
      <Markdown
        markdownit={markdownParser}
        style={markdownStyles}
        onLinkPress={isSafeMarkdownLink}>
        {text}
      </Markdown>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    marginTop: 6,
    minWidth: 0,
  },
});

const markdownStyles = StyleSheet.create({
  body: {
    color: '#263146',
    fontSize: 15,
    lineHeight: 22,
  },
  paragraph: {
    marginTop: 0,
    marginBottom: 10,
  },
  heading1: {
    color: '#182033',
    fontSize: 23,
    lineHeight: 29,
    fontWeight: '800',
    marginTop: 6,
    marginBottom: 10,
  },
  heading2: {
    color: '#182033',
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800',
    marginTop: 6,
    marginBottom: 8,
  },
  heading3: {
    color: '#263146',
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    marginTop: 4,
    marginBottom: 7,
  },
  heading4: {
    color: '#263146',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    marginTop: 4,
    marginBottom: 6,
  },
  heading5: {
    color: '#3c475b',
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
  },
  heading6: {
    color: '#58647a',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
  },
  strong: {
    fontWeight: '800',
  },
  em: {
    fontStyle: 'italic',
  },
  s: {
    textDecorationLine: 'line-through',
  },
  bullet_list: {
    marginBottom: 8,
  },
  ordered_list: {
    marginBottom: 8,
  },
  list_item: {
    marginBottom: 3,
  },
  bullet_list_icon: {
    color: '#116b58',
    marginLeft: 4,
    marginRight: 8,
  },
  ordered_list_icon: {
    color: '#116b58',
    marginLeft: 4,
    marginRight: 8,
    fontWeight: '700',
  },
  blockquote: {
    marginLeft: 0,
    marginVertical: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderLeftWidth: 3,
    borderLeftColor: '#69bda8',
    backgroundColor: '#f1f7f5',
  },
  code_inline: {
    color: '#8c2f48',
    backgroundColor: '#f2f4f8',
    borderColor: '#dce1ea',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
    fontFamily: 'Courier',
    fontSize: 13,
  },
  code_block: {
    color: '#e6edf3',
    backgroundColor: '#182033',
    borderColor: '#303b50',
    borderWidth: 1,
    borderRadius: 9,
    padding: 12,
    fontFamily: 'Courier',
    fontSize: 13,
    lineHeight: 19,
  },
  fence: {
    color: '#e6edf3',
    backgroundColor: '#182033',
    borderColor: '#303b50',
    borderWidth: 1,
    borderRadius: 9,
    padding: 12,
    fontFamily: 'Courier',
    fontSize: 13,
    lineHeight: 19,
  },
  link: {
    color: '#0b725e',
    textDecorationLine: 'underline',
  },
  hr: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 12,
    backgroundColor: '#cbd2de',
  },
  table: {
    marginVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#b8c1d2',
    borderRadius: 6,
  },
  tr: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#dce1ea',
  },
  th: {
    padding: 7,
    backgroundColor: '#edf1f6',
  },
  td: {
    padding: 7,
  },
});
