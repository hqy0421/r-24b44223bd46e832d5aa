import {displayFlag, displayStatus, FIELD_LABELS, visibleFields} from './schema.js';

const BLOCKS = [
  ['A', 1, 12],
  ['B', 13, 24],
  ['C', 25, 36]
];

export function resolveIndex(text, entries) {
  const query = text.trim().normalize('NFKC').toUpperCase();
  if (!query) return null;
  const numeric = /^0*(\d+)$/.exec(query);
  if (numeric) return entries[Number(numeric[1]) - 1] ?? null;
  return entries.find(entry =>
    entry.id.toUpperCase() === query || entry.label.toUpperCase() === query
  ) ?? null;
}

export function entryNumber(entries, entryId) {
  return entries.findIndex(entry => entry.id === entryId) + 1;
}

export function channels(entries) {
  return BLOCKS.map(([label, first, last]) => ({
    label,
    first,
    last: Math.min(last, entries.length),
    entries: entries.slice(first - 1, last)
  })).filter(block => block.entries.length);
}

export function summarizeEntry(entry) {
  const description = [displayStatus(entry.disposition)];
  if (entry.unit) description.push(entry.value + ' ' + entry.unit);
  if (entry.flag) description.push(displayFlag(entry.flag));
  return description.join(' · ');
}

export function formatResume(sample, resume) {
  const group = sample.groups.find(group => group.id === resume?.groupId);
  const entry = group?.entries.find(entry => entry.id === resume?.entryId);
  if (!entry) return '从样张开头继续';
  const field = FIELD_LABELS[resume.field];
  return group.label + ' / ' + entry.id + (field ? ' / ' + field : '');
}

export function searchEntries(session, query) {
  const tokens = query.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  return session.sample.groups.flatMap(group => {
    return group.entries.filter(original => {
      const entry = session.working(original, group);
      const index = [group.label, entry.id, entry.label, entry.description, entry.flag, entry.note]
        .join(' ').normalize('NFKC').toLowerCase();
      return tokens.every(token => index.includes(token));
    }).map(entry => ({group, entry: session.working(entry, group)}));
  });
}

function nearestEntry(group, entries, entryId) {
  if (!entries.length) return null;
  const origin = group.entries.findIndex(entry => entry.id === entryId);
  if (origin < 0) return entries[0];
  const order = new Map(group.entries.map((entry, index) => [entry.id, index]));
  return entries.reduce((best, entry) =>
    Math.abs(order.get(entry.id) - origin) < Math.abs(order.get(best.id) - origin) ? entry : best
  );
}

// 依据当前筛选视图与校核字段，把期望落点折算为可实际聚焦的位置，
// 并说明每一处回退的原因（条目被筛掉 / 字段被隐藏）。
export function resolveFocusPosition(session, groupId, desired) {
  const group = session.sample.groups.find(item => item.id === groupId);
  if (!group) return null;
  const view = groupId === session.groupId
    ? session.viewEntries
    : group.entries.filter(entry =>
        session.filter === 'all' || session.working(entry, group).disposition === session.filter);
  const reasons = [];
  if (!desired) {
    const first = view[0];
    return first ? {groupId, entryId: first.id, field: 'value', reasons} : null;
  }
  const knownField = FIELD_LABELS[desired.field] ? desired.field : 'value';
  if (!view.some(entry => entry.id === desired.entryId)) {
    const fallback = nearestEntry(group, view, desired.entryId);
    if (!fallback) return null;
    reasons.push('entry-filtered');
    const fields = visibleFields(session.fieldMode);
    const field = fields.includes(knownField) ? knownField : fields[0];
    if (field !== knownField) reasons.push('field-hidden');
    return {groupId, entryId: fallback.id, field, reasons};
  }
  const fields = visibleFields(session.fieldMode);
  if (!fields.includes(knownField)) {
    reasons.push('field-hidden');
    return {groupId, entryId: desired.entryId, field: fields[0], reasons};
  }
  return {groupId, entryId: desired.entryId, field: knownField, reasons};
}

export function focusFallbackNotice(position, desired, groupLabel) {
  if (!position || !position.reasons.length) return null;
  const parts = [];
  if (position.reasons.includes('entry-filtered')) {
    parts.push('原条目 ' + desired.entryId + ' 已被当前视图筛除，改定位到同组最近的 ' + position.entryId);
  }
  if (position.reasons.includes('field-hidden')) {
    parts.push('原字段 ' + FIELD_LABELS[desired.field] + ' 在当前校核字段下隐藏，改聚焦 ' +
      FIELD_LABELS[position.field]);
  }
  return groupLabel + '校样：' + parts.join('；');
}
