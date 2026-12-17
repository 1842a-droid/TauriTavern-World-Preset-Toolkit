// The transfer bundle and the native panel load separate copies of this module.
// Share only transient switch state on the manager, never on saved settings.
const pending = Symbol.for('worldPresetToolkit.applyingPreset');
const fields = ['prompts', 'prompt_order'];
const metadata = new Set(['name', 'extensions', 'strip_old_tool_calls', 'claude_fast_mode',
    'custom_models_by_source', 'additional_parameters_by_source', 'additional_parameters_migration_version']);
export const incompleteMessage = '预设缺少条目和排序数据，已暂停覆盖保存。请切换到完整副本或从「预设备份」恢复。';

export function isPresetShell(preset) {
    return Boolean(preset && !Array.isArray(preset.prompts) && !Array.isArray(preset.prompt_order) &&
        Object.keys(preset).every(key => metadata.has(key)));
}

export function beginPresetSwitch(manager, { preset, presetName } = {}) {
    if (!preset || !presetName) return;
    // TT applies only defined keys to the shared runtime. Supply the missing
    // lists on the incoming event copy so A never inherits B's lists.
    const stored = manager?.getCompletionPresetByName?.(presetName);
    for (const key of fields) {
        if (!Array.isArray(preset[key])) {
            preset[key] = Array.isArray(stored?.[key]) ? structuredClone(stored[key]) : [];
        }
    }
    if (manager?.getSelectedPresetName() === presetName) manager[pending] = { name: presetName, preset };
}

export function finishPresetSwitch(manager) {
    const switching = manager?.[pending];
    if (!switching || switching.name !== manager.getSelectedPresetName()) return;
    const live = manager.getPresetList()?.settings;
    // AFTER has no event payload. An older completion must not unlock a
    // newer selection, even when both selections have the same name.
    // TT replaces an empty prompts array with defaults, but fills order in place.
    if (live?.prompt_order === switching.preset.prompt_order) delete manager[pending];
}

export function isPresetReady(manager, name) {
    if (!name || name !== manager?.getSelectedPresetName?.() || manager[pending]?.name === name) return false;
    const live = manager.getPresetList?.()?.settings;
    return (!live?.preset_settings_openai || live.preset_settings_openai === name) &&
        !isPresetShell(manager.getCompletionPresetByName?.(name));
}

export function presetWriteIssue(manager, name, draft) {
    if (!draft || isPresetShell(draft)) return incompleteMessage;
    const list = manager?.getPresetList?.();
    const names = list?.preset_names;
    const index = Array.isArray(names) ? names.indexOf(name) : names?.[name];
    const stored = list?.presets?.[index];
    if (!stored) return '';
    if (manager[pending]?.name === name) return '预设正在切换，未覆盖原文件。请等加载完成后重试。';
    if (fields.some(key => Array.isArray(stored[key]) && !Array.isArray(draft?.[key])) ||
        (stored.prompts?.length && !draft?.prompts?.length)) {
        return '保存内容缺少原有条目或排序，已阻止覆盖。请检查预设或另存为新文件。';
    }
    return '';
}

// TT's generic getPresetSettings() has no OpenAI branch. Never serialize the
// entire serviceSettings object either: it contains connection-only fields.
export function promptSnapshot(manager, name, serialize) {
    const stored = manager?.getCompletionPresetByName(name);
    const live = manager?.getPresetList().settings;
    if (isPresetShell(stored)) throw new Error(incompleteMessage);
    if (!stored || !isPresetReady(manager, name) ||
        !Array.isArray(live?.prompts) || !Array.isArray(live.prompt_order)) {
        throw new Error('请等预设加载完成后重试。');
    }
    const current = serialize?.(live);
    const snapshot = {
        ...stored,
        ...current,
        prompts: live.prompts,
        prompt_order: live.prompt_order,
        extensions: { ...stored.extensions, ...live.extensions },
    };
    if (stored.extensions?.baibaiToolkit || live.extensions?.baibaiToolkit) {
        snapshot.extensions.baibaiToolkit = {
            ...stored.extensions?.baibaiToolkit,
            ...live.extensions?.baibaiToolkit,
        };
    }
    return structuredClone(snapshot);
}

// Resolve the drop against IDs, never prompt names or display indexes. Inside
// a group only its own slots move. Outside it a group moves as a whole.
export function movePromptRows(order, moving, anchor, after, peers) {
    const byId = new Map(order.map(entry => [entry.identifier, entry]));
    const source = new Set(moving);
    const target = new Set(anchor);
    if (!source.size || !target.size || byId.size !== order.length ||
        moving.some(id => !byId.has(id) || target.has(id)) || anchor.some(id => !byId.has(id))) {
        throw new Error('条目顺序已变化，请刷新后重试。');
    }
    const slots = peers && new Set(peers);
    const rows = slots ? order.filter(entry => slots.has(entry.identifier)) : order;
    const moved = rows.filter(entry => source.has(entry.identifier));
    const rest = rows.filter(entry => !source.has(entry.identifier));
    const matches = entry => target.has(entry.identifier);
    const index = after ? rest.findLastIndex(matches) : rest.findIndex(matches);
    if (index < 0 || moved.length !== source.size) throw new Error('分组已变化，请重新拖动。');
    rest.splice(index + Number(after), 0, ...moved);
    if (!slots) return rest;
    let i = 0;
    return order.map(entry => slots.has(entry.identifier) ? rest[i++] : entry);
}

// Persist only the new order, keeping unsaved edits and temporary toggle
// states out of the preset file. Other characters retain their own order.
export function withPromptOrder(preset, characterId, ids) {
    const bucket = preset.prompt_order?.find(item => String(item.character_id) === String(characterId));
    if (!Array.isArray(bucket?.order)) throw new Error('预设中没有当前角色的条目顺序，请先保存预设。');
    const previous = new Map(bucket.order.map(entry => [entry.identifier, entry]));
    const shared = ids.filter(id => previous.has(id));
    const slots = new Set(shared);
    if (previous.size !== bucket.order.length || slots.size !== shared.length) throw new Error('预设有重复的条目标识，未覆盖原顺序。');
    let i = 0;
    const order = bucket.order.map(entry => slots.has(entry.identifier) ? previous.get(shared[i++]) : entry);
    return { ...preset, prompt_order: preset.prompt_order.map(item => item === bucket ? { ...item, order } : item) };
}
