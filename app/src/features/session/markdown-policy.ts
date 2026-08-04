export function isSafeMarkdownLink(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
