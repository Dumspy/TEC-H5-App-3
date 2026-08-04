import assert from 'node:assert/strict';
import test from 'node:test';

import { isSafeMarkdownLink } from './markdown-policy';

test('allows web links and rejects local or executable URL schemes', () => {
  assert.equal(isSafeMarkdownLink('https://example.com/docs'), true);
  assert.equal(isSafeMarkdownLink('http://192.168.1.2/docs'), true);
  assert.equal(isSafeMarkdownLink('file:///private/file.txt'), false);
  assert.equal(isSafeMarkdownLink('javascript:alert(1)'), false);
  assert.equal(isSafeMarkdownLink('pi-companion://pair?token=secret'), false);
  assert.equal(isSafeMarkdownLink('/relative/path'), false);
});
