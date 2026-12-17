// TT's generic getPresetSettings() has no OpenAI branch. Never serialize the
// entire serviceSettings object either: it contains connection-only fields.
export function promptSnapshot(manager, name, serialize) {
    const stored = manager?.getCompletionPresetByName(name);
    const live = manager?.getPresetList().settings;
    if (!stored || manager.getSelectedPresetName() !== name ||
        (live?.preset_settings_openai && live.preset_settings_openai !== name) ||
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
