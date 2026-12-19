const RESTRICTION_TEXT = /\b(?:not\s+eligible|ineligible|shall\s+not|cannot\s+(?:apply|receive|continue|avail)|disqualif\w*|forfeit\w*|debar\w*|exclud\w*|exception|except\s+(?:where|when|for)|unless|prohibit\w*)\b/iu;

export function isRestrictiveClause(item) {
  if (item?.policyRole === 'exclusion') return true;
  const text = item?.evidence?.quote ?? item?.quote ?? '';
  return RESTRICTION_TEXT.test(text);
}

/** Select useful question coverage, not repeated mentions. Coverage means a
 * passage may address a question; it never means that the applicant qualifies. */
export function selectEvidence(items, limit, coverageFor) {
  const pool = items.map((item, order) => ({
    item,
    order,
    restrictive: isRestrictiveClause(item),
    targets: new Set(coverageFor(item)),
  }));
  const selected = [], covered = new Set();
  const take = candidate => {
    selected.push(candidate.item);
    for (const id of candidate.targets) covered.add(id);
    pool.splice(pool.indexOf(candidate), 1);
  };
  // Keep an explicit exclusion-section restriction in the packet even if positive
  // eligibility paragraphs cover more questions. Never optimize away negative evidence.
  const restriction = pool.filter(candidate => candidate.item.policyRole === 'exclusion')
    .sort((a, b) => b.targets.size - a.targets.size || a.order - b.order)[0];
  if (restriction && limit > 0) take(restriction);
  while (selected.length < limit && pool.length) {
    const gain = candidate => [...candidate.targets].filter(id => !covered.has(id)).length;
    const maxGain = Math.max(...pool.map(gain));
    const prioritizeRestrictions = maxGain === 0 && selected.length + pool.length > limit;
    const next = [...pool].sort((a, b) => {
      const gainDiff = gain(b) - gain(a);
      if (gainDiff !== 0) return gainDiff;
      if (prioritizeRestrictions) {
        const resDiff = Number(b.restrictive) - Number(a.restrictive);
        if (resDiff !== 0) return resDiff;
      }
      return a.order - b.order;
    })[0];
    take(next);
  }
  return selected;
}
