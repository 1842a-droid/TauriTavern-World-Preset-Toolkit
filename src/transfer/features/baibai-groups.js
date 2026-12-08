import { applyGroupData, readGroupData } from '../../../modules/group-data.js';
import { getSillyTavernContext } from '../core/utils.js';

function read(name) {
  const manager = getSillyTavernContext().getPresetManager('openai');
  const stored = manager?.getCompletionPresetByName(name)?.extensions;
  const live = manager?.readPresetExtensionField?.({ name, path: '' });
  return readGroupData({ ...stored, ...live, baibaiToolkit: { ...stored?.baibaiToolkit, ...live?.baibaiToolkit } });
}

export function getAllPresetGroupings(name, identifiers) {
  const data = read(name);
  const members = new Map();
  for (const id of identifiers) {
    const group = data.members.get(id);
    if (!group) continue;
    if (!members.has(group)) members.set(group, []);
    members.get(group).push(id);
  }
  return data.groups.map(group => ({ ...group, memberIdentifiers: members.get(group.id) ?? [] }));
}

export function getPresetGroupingIdForIdentifier(presetName, identifier) {
  return read(presetName).members.get(identifier);
}

// Preserve the host's group annotations when using the original transfer panel.
export function applyGroupingChangesToPresetData(preset, orderedIdentifiers, { movedIdentifiers, reassignOptions, preservedGroups }) {
  const data = readGroupData(preset.extensions);
  const allowed = new Set(orderedIdentifiers);
  const anchorGroup = data.members.get(reassignOptions?.targetIdentifier);
  const requestedGroup = reassignOptions?.targetGroupId || anchorGroup;
  const target = data.groups.some(item => item.id === requestedGroup) ? requestedGroup : null;
  for (const id of movedIdentifiers ?? []) {
    if (!allowed.has(id)) continue;
    if (target) data.members.set(id, target);
    else data.members.delete(id);
  }
  for (const group of preservedGroups ?? []) {
    const id = crypto.randomUUID();
    data.groups.push({ id, name: group.name, collapsed: false, enabled: true });
    for (const member of group.memberIdentifiers) if (allowed.has(member)) data.members.set(member, id);
  }
  if (data.groups.length || preset.extensions?.baibaiToolkit?.presetPromptGroups) applyGroupData(preset, data);
}
