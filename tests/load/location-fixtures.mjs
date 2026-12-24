const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Reject bad input before starting any VUs. Never print tokens or fixture contents.
export function validateFixtures(owners, groupId, viewer) {
  if (!uuid.test(groupId) || typeof viewer !== 'string' || !viewer.trim()) {
    throw new Error('Set GROUP_ID and VIEWER_TOKEN for the synthetic group.');
  }
  if (!Array.isArray(owners) || owners.length !== 500) {
    throw new Error('TC-LOC-06 needs exactly 500 synthetic owners.');
  }
  const shares = new Set();
  const tokens = new Set([viewer]);
  for (const owner of owners) {
    if (!uuid.test(owner?.shareId) || shares.has(owner.shareId.toLowerCase())) {
      throw new Error('Each share must have a distinct UUID.');
    }
    if (typeof owner.token !== 'string' || !owner.token.trim() || tokens.has(owner.token)) {
      throw new Error('Use distinct owner and observer tokens.');
    }
    shares.add(owner.shareId.toLowerCase());
    tokens.add(owner.token);
  }
  return owners;
}
