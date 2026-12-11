import {
  DENSITIES, DISPOSITIONS, FIELD_MODES, FIELD_ORDER, FOCUS_FIELDS, VIEWS,
  entryKey, matchesChoice, normalizeField, resolveEntry
} from './schema.js';

const STORAGE_PREFIX = 'accessible-focus-cost/editor/';
const STORAGE_FORMAT = 2;

export class ReviewSession {
  constructor(sample, storage) {
    this.sample = sample;
    this.storage = storage;
    this.storageKey = STORAGE_PREFIX + sample.id + '/' + sample.edition;
    this.groupId = sample.groups[0].id;
    this.layout = 'airy';
    this.filter = 'all';
    this.fieldMode = 'all';
    this.reference = false;
    this.collapsed = false;
    this.revision = 0;
    this.overrides = new Map();
    this.placement = null;
    this.lastTrail = [];
    this.resourceReceipt = null;
    this.focusMemory = new Map();
    this.restoreLocal();
  }

  get group() {
    return this.sample.groups.find(group => group.id === this.groupId);
  }

  original(entry, group = this.group) {
    return resolveEntry(this.sample, group.id, entry.id)?.entry ?? entry;
  }

  working(entry, group = this.group) {
    return {...entry, ...this.overrides.get(entryKey(group.id, entry.id))};
  }

  get viewEntries() {
    return this.group.entries.filter(entry =>
      this.filter === 'all' || this.working(entry).disposition === this.filter
    );
  }

  update(entryId, field, value) {
    const resolved = resolveEntry(this.sample, this.groupId, entryId);
    if (!resolved) return false;
    let after;
    if (field === 'disposition') {
      if (!matchesChoice(DISPOSITIONS, value)) return false;
      after = value;
    } else {
      if (!FIELD_ORDER.includes(field)) return false;
      after = normalizeField(field, value);
    }
    const current = this.working(resolved.entry);
    if (current[field] === after) return false;

    const overrides = {...this.overrides.get(resolved.key)};
    if (after === resolved.entry[field]) {
      delete overrides[field];
    } else {
      overrides[field] = after;
    }
    if (Object.keys(overrides).length) {
      this.overrides.set(resolved.key, overrides);
    } else {
      this.overrides.delete(resolved.key);
    }
    this.revision++;
    this.saveLocal();
    return true;
  }

  selectGroup(id) {
    if (!this.sample.groups.some(group => group.id === id) || id === this.groupId) return false;
    this.groupId = id;
    this.saveLocal();
    return true;
  }

  groupAfter(offset) {
    const groups = this.sample.groups;
    const index = groups.findIndex(group => group.id === this.groupId);
    return groups[(index + offset + groups.length) % groups.length];
  }

  // 记下某组最后审读的条目与字段，供键盘返回和交接复开时恢复。
  rememberFocus(groupId, entryId, field) {
    const resolved = resolveEntry(this.sample, groupId, entryId);
    if (!resolved || !FOCUS_FIELDS.includes(field)) return false;
    this.focusMemory.set(groupId, {entryId, field});
    this.saveLocal();
    return true;
  }

  recallFocus(groupId = this.groupId) {
    const memory = this.focusMemory.get(groupId);
    if (!memory) return null;
    const resolved = resolveEntry(this.sample, groupId, memory.entryId);
    if (!resolved || !FOCUS_FIELDS.includes(memory.field)) return null;
    return {groupId, entryId: memory.entryId, field: memory.field};
  }

  setPreference(kind, value) {
    const choices = {layout: DENSITIES, filter: VIEWS, fieldMode: FIELD_MODES};
    if (!choices[kind] || !matchesChoice(choices[kind], value) || this[kind] === value) return false;
    this[kind] = value;
    this.saveLocal();
    return true;
  }

  toStored() {
    return {
      version: STORAGE_FORMAT,
      groupId: this.groupId,
      layout: this.layout,
      fieldMode: this.fieldMode,
      revision: this.revision,
      records: [...this.overrides].map(([key, fields]) => ({key, fields})),
      focusMemory: [...this.focusMemory].map(([groupId, position]) => ({groupId, ...position}))
    };
  }

  loadRecords(records) {
    if (!Array.isArray(records)) return;
    for (const record of records) {
      if (typeof record?.key !== 'string' || !record.fields) continue;
      const [group, entry] = record.key.split('/');
      const resolved = resolveEntry(this.sample, group, entry);
      if (!resolved) continue;
      const update = {};
      for (const field of FIELD_ORDER) {
        if (typeof record.fields[field] === 'string') {
          const value = normalizeField(field, record.fields[field]);
          if (value !== resolved.entry[field]) update[field] = value;
        }
      }
      const disposition = record.fields.disposition;
      if (matchesChoice(DISPOSITIONS, disposition) && disposition !== resolved.entry.disposition) {
        update.disposition = disposition;
      }
      if (Object.keys(update).length) this.overrides.set(resolved.key, update);
    }
  }

  restoreLocal() {
    try {
      const saved = JSON.parse(this.storage?.getItem(this.storageKey) ?? 'null');
      if (![1, 2].includes(saved?.version)) return;
      this.loadRecords(saved.records);
      if (this.sample.groups.some(group => group.id === saved.groupId)) this.groupId = saved.groupId;
      if (matchesChoice(DENSITIES, saved.layout)) this.layout = saved.layout;
      if (matchesChoice(FIELD_MODES, saved.fieldMode)) this.fieldMode = saved.fieldMode;
      if (Number.isSafeInteger(saved.revision) && saved.revision > 0) this.revision = saved.revision;
      if (Array.isArray(saved.focusMemory)) {
        for (const item of saved.focusMemory) {
          if (typeof item?.groupId === 'string' && typeof item.entryId === 'string' &&
            FOCUS_FIELDS.includes(item.field) &&
            resolveEntry(this.sample, item.groupId, item.entryId)) {
            this.focusMemory.set(item.groupId, {entryId: item.entryId, field: item.field});
          }
        }
      }
    } catch {
      return;
    }
  }

  saveLocal() {
    try {
      this.storage?.setItem(this.storageKey, JSON.stringify(this.toStored()));
    } catch {
      return false;
    }
    return true;
  }

  reset() {
    this.overrides.clear();
    this.groupId = this.sample.groups[0].id;
    this.filter = 'all';
    this.layout = 'airy';
    this.fieldMode = 'all';
    this.reference = false;
    this.collapsed = false;
    this.revision = 0;
    this.placement = null;
    this.lastTrail = [];
    this.resourceReceipt = null;
    this.focusMemory.clear();
    this.saveLocal();
  }
}

export function tally(session, entries, group = session.group) {
  const counts = {total: entries.length, pending: 0, verified: 0, question: 0};
  for (const entry of entries) {
    const {disposition} = session.working(entry, group);
    counts[disposition]++;
  }
  return counts;
}

export function findIssues(session, scope = 'current') {
  const groups = scope === 'all' ? session.sample.groups : [session.group];
  return groups.flatMap(group =>
    group.entries.map(entry => ({group, entry: session.working(entry, group)}))
      .filter(({entry}) => entry.disposition === 'question')
  );
}
