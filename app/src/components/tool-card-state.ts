export function canExpandToolCard(
  detail: string | undefined,
  summaryIsTruncated: boolean,
): boolean {
  return Boolean(detail && summaryIsTruncated);
}

export function toggleToolCardExpanded(canExpand: boolean, expanded: boolean): boolean {
  return canExpand ? !expanded : false;
}

export function visibleToolCardText(
  summary: string,
  detail: string | undefined,
  canExpand: boolean,
  expanded: boolean,
): string {
  return detail && canExpand && expanded ? detail : summary;
}
