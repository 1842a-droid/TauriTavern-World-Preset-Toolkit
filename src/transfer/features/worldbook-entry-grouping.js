import { getWorldInfoModule } from '../core/worldbook-api.js';
import { getFreeWorldEntryUid } from '../core/worldbook-data-pure.js';
import { generateUUID } from '../core/utils.js';

function orderByDisplayIndex(data) {
  return Object.values(data.entries).filter(Boolean)
    .sort((a, b) => (a.displayIndex ?? a.uid) - (b.displayIndex ?? b.uid))
    .map(entry => String(entry.uid));
}

function membersBetween(order, start, end) {
  const a = order.indexOf(String(start));
  const b = order.indexOf(String(end));
  return a < 0 || b < 0 ? [] : order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

function rawGroupings(data) {
  const groups = data.extensions?.presetTransfer?.worldbookEntryGrouping;
  return Array.isArray(groups) ? groups : [];
}

function withMembers(group, memberUids) {
  return { ...group, memberUids, startUid: memberUids[0], endUid: memberUids.at(-1) };
}

export function readEntryGroups(data, visibleOrder = []) {
  // Only old range-based groups need a sorted copy of the entire book.
  let order, available;
  function exists(uid) {
    if (Object.hasOwn(data.entries, uid) && String(data.entries[uid]?.uid) === uid) return true;
    // Verify non-standard keys before treating a saved member as deleted.
    available ??= new Set(order ?? Object.values(data.entries).filter(Boolean).map(entry => String(entry.uid)));
    return available.has(uid);
  }
  return rawGroupings(data).filter(group => group && typeof group === 'object').map((group, index) => {
    const identity = { id: group.id || 'legacy-' + index, name: group.name || group.groupName || '分组', mode: 'inclusive' };
    if (Array.isArray(group.memberUids)) {
      return withMembers(identity, [...new Set(group.memberUids.map(String))].filter(exists));
    }
    order ??= orderByDisplayIndex(data);
    const startIndex = group.startIndex ?? group.legacyStartIndex;
    const endIndex = group.endIndex ?? group.legacyEndIndex;
    const indexOrder = visibleOrder[startIndex] && visibleOrder[endIndex] ? visibleOrder : order;
    const start = group.startUid ?? indexOrder[startIndex];
    const end = group.endUid ?? indexOrder[endIndex];
    const members = membersBetween(visibleOrder, start, end).filter(exists);
    const resolved = members.length ? members : membersBetween(order, start, end);
    // A range saved by an older version may have already lost one of its anchors.
    return withMembers(identity, resolved.length ? resolved : [...new Set([String(start), String(end)])].filter(exists));
  });
}

export function groupWorldEntryRows(orderedUids, groups) {
  const owner = new Map();
  const blocks = groups.map(group => ({ group, orderedMembers: [] }));
  for (const block of blocks) {
    for (const uid of block.group.memberUids) if (!owner.has(uid)) owner.set(uid, block);
  }
  for (const uid of orderedUids) owner.get(uid)?.orderedMembers.push(uid);
  return blocks.filter(block => block.orderedMembers.length || !block.group.memberUids.length);
}

// Start from TT's sorted result. Each group takes the position of its first
// matching member, including when the first enabled member changes.
export function prioritizeWorldEntries(uids, groups, disabled, { worldGroupsFirst, worldEnabledFirst }) {
  const ranked = worldEnabledFirst
    ? [...uids.filter(uid => !disabled.has(uid)), ...uids.filter(uid => disabled.has(uid))]
    : uids;
  if (!groups.length) return ranked;

  const members = new Map();
  for (const { orderedMembers } of groupWorldEntryRows(ranked, groups)) {
    for (const uid of orderedMembers) members.set(uid, orderedMembers);
  }
  const result = [];
  const loose = worldGroupsFirst ? [] : result;
  for (const uid of ranked) {
    const block = members.get(uid);
    if (!block) loose.push(uid);
    else if (uid === block[0]) result.push(...block);
  }
  return worldGroupsFirst ? result.concat(loose) : result;
}

function writeEntryGroups(data, groups) {
  if (!data.extensions || typeof data.extensions !== 'object' || Array.isArray(data.extensions)) data.extensions = {};
  if (!data.extensions.presetTransfer || typeof data.extensions.presetTransfer !== 'object') data.extensions.presetTransfer = {};
  data.extensions.presetTransfer.worldbookEntryGrouping = groups;
}

export async function getAllWorldbookEntryGroupings(name, visibleOrder) {
  const mod = await getWorldInfoModule();
  const data = await mod.loadWorldInfo(name);
  if (!data?.entries) return [];
  const groups = readEntryGroups(data, visibleOrder);
  const raw = rawGroupings(data);
  // Persist membership on upgrade and remove deleted UIDs before TT can reuse them.
  if (raw.length && (groups.length !== raw.length || groups.some((group, index) =>
    !Array.isArray(raw[index]?.memberUids) || group.memberUids.length !== raw[index].memberUids.length))) {
    await saveEntryGroups(mod, name, data, groups);
  }
  return groups.map(group => ({
    ...group,
    enabledCount: group.memberUids.filter(uid => !data.entries[uid].disable).length,
  }));
}

async function editEntryGroups(name, edit) {
  const mod = await getWorldInfoModule();
  const data = await mod.loadWorldInfo(name);
  if (!data?.entries) throw new Error('无法读取世界书');
  const groups = readEntryGroups(data);
  await saveEntryGroups(mod, name, data, edit(groups, data) ?? groups);
}

async function saveEntryGroups(mod, name, data, groups) {
  const original = structuredClone(data.extensions);
  writeEntryGroups(data, groups);
  try {
    await mod.saveWorldInfo(name, data, true);
  } catch (error) {
    if (original === undefined) delete data.extensions;
    else data.extensions = original;
    throw error;
  }
  // The native editor keeps a separate snapshot in its entry handlers.
  mod.reloadEditor(name);
}

export function addWorldbookEntryGrouping(name, startUid, endUid, groupName, orderedUids) {
  const members = membersBetween(orderedUids, startUid, endUid);
  return editEntryGroups(name, groups => {
    if (!members.length || groups.some(group => group.memberUids.some(uid => members.includes(uid)))) {
      throw new Error('选择范围包含已分组条目，或条目已变更');
    }
    groups.push(withMembers({ id: generateUUID(), name: groupName, mode: 'inclusive' }, members));
  });
}

export function updateWorldbookEntryGrouping(name, groupId, groupName) {
  return editEntryGroups(name, groups => {
    const group = groups.find(item => item.id === groupId);
    if (!group) throw new Error('分组已变更');
    group.name = groupName;
  });
}

export function removeWorldbookEntryGrouping(name, groupId) {
  return editEntryGroups(name, groups => {
    const index = groups.findIndex(group => group.id === groupId);
    if (index === -1) throw new Error('分组已变更');
    groups.splice(index, 1);
  });
}

export function assignWorldEntryToGroup(groups, uid, groupId) {
  const key = String(uid);
  if (groupId !== null && !groups.some(group => group.id === groupId)) throw new Error('目标分组已变更');
  return groups.map(group => {
    if (group.id === groupId) return withMembers(group, [...new Set([...group.memberUids, key])]);
    return withMembers(group, group.memberUids.filter(member => member !== key));
  });
}

export function moveWorldbookEntryToGroup(name, uid, groupId) {
  return editEntryGroups(name, (groups, data) => {
    if (!Object.hasOwn(data.entries, uid)) throw new Error('条目已变更');
    return assignWorldEntryToGroup(groups, uid, groupId);
  });
}

export async function toggleWorldbookEntryGroup(name, groupId, readEditorDocument) {
  const mod = await getWorldInfoModule();
  const loaded = await mod.loadWorldInfo(name);
  if (!loaded?.entries) throw new Error('无法读取世界书');
  const group = readEntryGroups(loaded).find(item => item.id === groupId);
  if (!group?.memberUids.length) throw new Error('分组没有可切换的条目');
  const editor = readEditorDocument?.(mod.worldInfoCache);
  const live = group.memberUids.every(uid => editor?.entries?.[uid]) ? editor : null;
  const data = live ?? loaded;
  const before = structuredClone(data);
  const enable = group.memberUids.some(uid => data.entries[uid].disable);
  for (const uid of group.memberUids) {
    const entry = data.entries[uid];
    entry.disable = !enable;
    mod.setWIOriginalDataValue(data, entry.uid, 'enabled', enable);
  }
  try {
    await mod.saveWorldInfo(name, data, true);
  } catch (error) {
    // Keep entry references held by the rendered editor when restoring the fields.
    const oldEntries = before.originalData?.entries;
    const currentEntries = data.originalData?.entries;
    const oldOriginals = new Map(Array.isArray(oldEntries) ? oldEntries.map(entry => [String(entry.uid), entry]) : []);
    const originals = new Map(Array.isArray(currentEntries) ? currentEntries.map(entry => [String(entry.uid), entry]) : []);
    for (const uid of group.memberUids) {
      if (data.entries[uid]?.disable !== !enable) continue;
      data.entries[uid].disable = before.entries[uid].disable;
      const original = originals.get(uid);
      const previous = oldOriginals.get(uid);
      if (original?.enabled !== enable) continue;
      if (previous && Object.hasOwn(previous, 'enabled')) original.enabled = previous.enabled;
      else delete original.enabled;
    }
    throw error;
  }
  if (!live) mod.reloadEditor(name);
  return enable;
}

export function prepareWorldGroupMove(source, target, groupId) {
  const groups = readEntryGroups(source);
  const index = groups.findIndex(group => group.id === groupId);
  const group = groups[index];
  if (!group?.memberUids.length) throw new Error('分组没有可移动的条目');
  const targetGroups = readEntryGroups(target);
  const names = new Set(targetGroups.map(item => item.name));
  let name = group.name;
  for (let suffix = 2; names.has(name); suffix++) name = group.name + '（' + suffix + '）';

  let nextIndex = Object.values(target.entries).filter(Boolean)
    .reduce((max, entry) => Math.max(max, entry.displayIndex ?? entry.uid), -1) + 1;
  const memberUids = [];
  for (const sourceUid of group.memberUids) {
    const entry = structuredClone(source.entries[sourceUid]);
    const newUid = getFreeWorldEntryUid(target);
    const displayIndex = nextIndex++;
    target.entries[newUid] = { ...entry, uid: newUid, displayIndex };
    if (Array.isArray(source.originalData?.entries)) {
      const originals = source.originalData.entries;
      const originalIndex = originals.findIndex(item => String(item.uid) === sourceUid);
      if (originalIndex !== -1) {
        const [original] = originals.splice(originalIndex, 1);
        if (Array.isArray(target.originalData?.entries)) {
          target.originalData.entries.push({ ...original, uid: newUid,
            extensions: { ...original.extensions, display_index: displayIndex } });
        }
      }
    }
    delete source.entries[sourceUid];
    memberUids.push(String(newUid));
  }
  targetGroups.push(withMembers({ ...group, name, id: generateUUID() }, memberUids));
  groups.splice(index, 1);
  writeEntryGroups(source, groups);
  writeEntryGroups(target, targetGroups);
  return memberUids.length;
}

let movingGroup = false;

function restoreBook(data, original) {
  for (const key of ['entries', 'originalData', 'extensions']) {
    if (Object.hasOwn(original, key)) data[key] = original[key];
    else delete data[key];
  }
}

export async function moveWorldbookEntryGrouping(sourceName, targetName, groupId) {
  if (movingGroup) throw new Error('正在移动另一组条目');
  if (sourceName === targetName) throw new Error('请选择另一部世界书');
  movingGroup = true;
  try {
    const mod = await getWorldInfoModule();
    if (!mod.world_names.includes(sourceName) || !mod.world_names.includes(targetName)) throw new Error('源或目标世界书已变更');
    const [sourceBefore, targetBefore] = await Promise.all([mod.loadWorldInfo(sourceName), mod.loadWorldInfo(targetName)]);
    if (!sourceBefore?.entries || !targetBefore?.entries) throw new Error('无法读取源或目标世界书');
    const source = structuredClone(sourceBefore);
    const target = structuredClone(targetBefore);
    const count = prepareWorldGroupMove(source, target, groupId);
    try {
      await mod.saveWorldInfo(targetName, target, true);
    } catch (error) {
      // TT also updates its cache when the request fails.
      restoreBook(target, targetBefore);
      throw error;
    }
    let sourceSaveStarted = false;
    try {
      const current = await mod.loadWorldInfo(sourceName);
      if (JSON.stringify(current) !== JSON.stringify(sourceBefore)) throw new Error('移动期间源世界书已修改，请重新操作。');
      sourceSaveStarted = true;
      await mod.saveWorldInfo(sourceName, source, true);
    } catch (error) {
      try {
        if (sourceSaveStarted) restoreBook(source, sourceBefore);
        const currentTarget = await mod.loadWorldInfo(targetName);
        if (JSON.stringify(currentTarget) !== JSON.stringify(target)) throw new Error('目标书已修改');
        await mod.saveWorldInfo(targetName, targetBefore, true);
      } catch {
        throw new Error('原组仍在源世界书，目标书可能留有副本，请先检查目标书。');
      }
      throw error;
    }
    mod.reloadEditor(sourceName);
    mod.reloadEditor(targetName);
    return count;
  } finally {
    movingGroup = false;
  }
}
