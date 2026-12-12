import { getPresetTransferSettingsNode, trySaveSillyTavernSettings } from './pt-extension-settings.js';

const STORAGE_KEY = 'pt-preset-list-grouping-state';
const EXTENSION_SETTINGS_KEY = 'presetListGroupingState';
const GROUP_TOKEN_PREFIX = 'g:';
const ITEM_TOKEN_PREFIX = 'p:';

export function loadPresetListGroupState() {
  // 优先使用 SillyTavern 的服务器同步设置
  try {
    const { node } = getPresetTransferSettingsNode();
    const raw = node?.[EXTENSION_SETTINGS_KEY];
    const shared = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (shared && typeof shared === 'object') {
      return normalizeGroupState(shared);
    }
  } catch {
    // 回退到 localStorage
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { groups: {}, order: [], collapsed: {} };
    const parsed = JSON.parse(raw);
    return normalizeGroupState(parsed);
  } catch {
    return { groups: {}, order: [], collapsed: {} };
  }
}

/**
 * 保存预设列表分组状态到存储
 * @param {Object} state - 分组状态对象
 */
export function savePresetListGroupState(state) {
  const normalized = normalizeGroupState(state);

  // 优先保存到服务器同步设置
  try {
    const { context, node } = getPresetTransferSettingsNode({ create: true });
    if (node) {
      node[EXTENSION_SETTINGS_KEY] = normalized;
      trySaveSillyTavernSettings(context);
    }
  } catch {
    // 忽略错误
  }

  // 保留 localStorage 以向后兼容
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // 忽略错误
  }
}

/**
 * 规范化分组状态对象
 * @param {Object} raw - 原始状态对象
 * @returns {Object} - 规范化后的状态对象
 */
function normalizeGroupState(raw) {
  const state = raw && typeof raw === 'object' ? raw : {};

  const groups = Object.create(null);
  const rawGroups = state.groups && typeof state.groups === 'object' ? state.groups : {};
  for (const [name, members] of Object.entries(rawGroups)) {
    const groupName = String(name ?? '').trim();
    if (!groupName) continue;

    const arr = Array.isArray(members) ? members : [];
    const out = [];
    const seen = new Set();
    for (const m of arr) {
      const t = String(m ?? '').trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
    groups[groupName] = out;
  }

  const order = Array.isArray(state.order) ? state.order.map((t) => String(t ?? '').trim()).filter(Boolean) : [];

  const collapsed = Object.create(null);
  const rawCollapsed = state.collapsed && typeof state.collapsed === 'object' ? state.collapsed : {};
  for (const [name, value] of Object.entries(rawCollapsed)) {
    const groupName = String(name ?? '').trim();
    if (!groupName) continue;
    collapsed[groupName] = !!value;
  }

  return { groups, order, collapsed };
}

export function normalizePresetListGroupState(raw) {
  return normalizeGroupState(raw);
}

function groupToken(name) {
  const trimmed = String(name ?? '').trim();
  return trimmed ? `${GROUP_TOKEN_PREFIX}${trimmed}` : '';
}

function itemToken(name) {
  const trimmed = String(name ?? '').trim();
  return trimmed ? `${ITEM_TOKEN_PREFIX}${trimmed}` : '';
}

function parseOrderToken(raw) {
  const token = String(raw ?? '').trim();
  if (!token) return { type: 'empty', value: '' };
  if (token.startsWith(GROUP_TOKEN_PREFIX)) return { type: 'group', value: token.slice(GROUP_TOKEN_PREFIX.length).trim() };
  if (token.startsWith(ITEM_TOKEN_PREFIX)) return { type: 'item', value: token.slice(ITEM_TOKEN_PREFIX.length).trim() };
  return { type: 'unknown', value: token };
}

function normalizeNameList(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const name = String(raw ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

export function setPresetListGroupOrder(state, orderTokens) {
  const next = normalizeGroupState(state);
  const order = Array.isArray(orderTokens) ? orderTokens : [];
  const out = [];
  const seen = new Set();
  const groups = next.groups || {};
  const groupedNames = new Set();
  for (const members of Object.values(groups)) {
    for (const name of Array.isArray(members) ? members : []) {
      const trimmed = String(name ?? '').trim();
      if (trimmed) groupedNames.add(trimmed);
    }
  }

  for (const raw of order) {
    const parsed = parseOrderToken(raw);
    if (parsed.type === 'group') {
      const name = String(parsed.value ?? '').trim();
      const token = groupToken(name);
      if (!token || !groups[name] || seen.has(token)) continue;
      seen.add(token);
      out.push(token);
      continue;
    }

    if (parsed.type === 'item') {
      const name = String(parsed.value ?? '').trim();
      const token = itemToken(name);
      if (!token || groupedNames.has(name) || seen.has(token)) continue;
      seen.add(token);
      out.push(token);
    }
  }

  next.order = out;
  return normalizeGroupState(next);
}

export function setPresetListGroupCollapsed(state, groupName, collapsed) {
  const next = normalizeGroupState(state);
  const name = String(groupName ?? '').trim();
  if (!name) return next;
  if (!next.collapsed || typeof next.collapsed !== 'object') next.collapsed = {};
  next.collapsed[name] = !!collapsed;
  return normalizeGroupState(next);
}

export function removePresetsFromAllGroups(state, presetNames) {
  const next = normalizeGroupState(state);
  const targets = new Set(normalizeNameList(presetNames));
  if (!targets.size) return next;

  for (const [groupName, members] of Object.entries(next.groups || {})) {
    if (!Array.isArray(members)) continue;
    next.groups[groupName] = members.filter((name) => !targets.has(String(name ?? '').trim()));
  }

  const grouped = new Set();
  for (const members of Object.values(next.groups || {})) {
    for (const name of Array.isArray(members) ? members : []) {
      const trimmed = String(name ?? '').trim();
      if (trimmed) grouped.add(trimmed);
    }
  }

  const order = Array.isArray(next.order) ? next.order.slice() : [];
  const tokens = new Set(order);
  for (const name of targets) {
    if (grouped.has(name)) continue;
    const token = itemToken(name);
    if (token && !tokens.has(token)) {
      tokens.add(token);
      order.push(token);
    }
  }

  next.order = order;
  return normalizeGroupState(next);
}

export function assignPresetsToGroup(state, { presetNames, groupName }) {
  const trimmedGroup = String(groupName ?? '').trim();
  if (!trimmedGroup) return normalizeGroupState(state);

  let next = normalizeGroupState(state);
  const targets = normalizeNameList(presetNames);
  if (!targets.length) return next;

  next = removePresetsFromAllGroups(next, targets);

  if (!next.groups || typeof next.groups !== 'object') next.groups = {};
  if (!Array.isArray(next.groups[trimmedGroup])) next.groups[trimmedGroup] = [];
  if (!next.collapsed || typeof next.collapsed !== 'object') next.collapsed = {};
  if (typeof next.collapsed[trimmedGroup] !== 'boolean') next.collapsed[trimmedGroup] = false;

  const existingMembers = normalizeNameList(next.groups[trimmedGroup]);
  const seen = new Set(existingMembers);
  for (const name of targets) {
    if (seen.has(name)) continue;
    seen.add(name);
    existingMembers.push(name);
  }
  next.groups[trimmedGroup] = existingMembers;

  const groupTok = groupToken(trimmedGroup);
  if (groupTok && !next.order.includes(groupTok)) next.order.push(groupTok);

  next.order = (Array.isArray(next.order) ? next.order : []).filter((raw) => {
    const parsed = parseOrderToken(raw);
    if (parsed.type !== 'item') return true;
    return !targets.includes(String(parsed.value ?? '').trim());
  });

  return normalizeGroupState(next);
}

export function renamePresetListGroupInState(state, oldName, newName) {
  const next = normalizeGroupState(state);
  const oldTrimmed = String(oldName ?? '').trim();
  const newTrimmed = String(newName ?? '').trim();
  if (!oldTrimmed || !newTrimmed || oldTrimmed === newTrimmed) return next;
  if (!next.groups[oldTrimmed] || next.groups[newTrimmed]) return next;

  const members = next.groups[oldTrimmed];
  next.groups[newTrimmed] = Array.isArray(members) ? members.slice() : [];
  delete next.groups[oldTrimmed];

  if (!next.collapsed || typeof next.collapsed !== 'object') next.collapsed = {};
  if (Object.prototype.hasOwnProperty.call(next.collapsed, oldTrimmed)) {
    next.collapsed[newTrimmed] = next.collapsed[oldTrimmed];
    delete next.collapsed[oldTrimmed];
  }

  const oldTok = groupToken(oldTrimmed);
  const newTok = groupToken(newTrimmed);
  next.order = (Array.isArray(next.order) ? next.order : []).map((raw) => {
    const parsed = parseOrderToken(raw);
    if (parsed.type === 'group' && String(parsed.value ?? '').trim() === oldTrimmed) return newTok;
    return raw;
  });

  if (newTok && !next.order.includes(newTok)) next.order.push(newTok);
  if (oldTok) next.order = next.order.filter((token) => token !== oldTok);

  return normalizeGroupState(next);
}

export function deletePresetListGroupInState(state, groupName) {
  const next = normalizeGroupState(state);
  const trimmed = String(groupName ?? '').trim();
  if (!trimmed || !next.groups[trimmed]) return next;

  const members = Array.isArray(next.groups[trimmed]) ? next.groups[trimmed] : [];
  delete next.groups[trimmed];
  if (next.collapsed && Object.prototype.hasOwnProperty.call(next.collapsed, trimmed)) {
    delete next.collapsed[trimmed];
  }

  const order = Array.isArray(next.order) ? next.order.slice() : [];
  const orderSet = new Set(order);
  for (const name of normalizeNameList(members)) {
    const token = itemToken(name);
    if (token && !orderSet.has(token)) {
      orderSet.add(token);
      order.push(token);
    }
  }

  const tok = groupToken(trimmed);
  next.order = order.filter((raw) => raw !== tok);

  return normalizeGroupState(next);
}
