export const groupPath = 'baibaiToolkit.presetPromptGroups';
export const favoritesPath = 'baibaiToolkit.presetPromptFavorites';

export function readGroupData(extensions) {
    const legacy = extensions?.worldPresetToolkit?.promptMetadata;
    const native = extensions?.baibaiToolkit?.presetPromptGroups;
    const favoriteData = extensions?.baibaiToolkit?.presetPromptFavorites ?? legacy?.favorites;
    const groups = [];
    const known = new Set();
    const definitions = native?.groups ?? legacy?.groups;
    if (Array.isArray(definitions)) {
        for (const group of definitions) {
            const id = group?.id;
            if (typeof id !== 'string' || !id || known.has(id)) continue;
            known.add(id);
            groups.push({ id, name: String(group.name || '未命名分组'), order: Number.isFinite(group.order) ? group.order : groups.length,
                collapsed: Boolean(group.collapsed), enabled: group.enabled !== false });
        }
    }
    groups.sort((a, b) => a.order - b.order);
    const data = native?.prompts ?? legacy?.members ?? {};
    const members = new Map(Object.entries(data).flatMap(([id, member]) => {
        const group = typeof member === 'string' ? member : member?.groupId;
        return known.has(group) ? [[id, group]] : [];
    }));
    const rawFavorites = Array.isArray(favoriteData) ? favoriteData : favoriteData?.promptIds;
    const favorites = Array.isArray(rawFavorites) ? [...new Set(rawFavorites.filter(id => typeof id === 'string'))] : [];
    return { groups, members, favorites, favoritesCollapsed: Boolean(favoriteData?.collapsed) };
}

export function serializeGroups(data) {
    return {
        groups: data.groups.map((group, order) => ({ ...group, order })),
        prompts: Object.fromEntries([...data.members].map(([id, groupId]) => [id, { groupId }])),
    };
}

export function serializeFavorites(data) {
    return { promptIds: data.favorites, collapsed: data.favoritesCollapsed };
}

export function applyGroupData(preset, data) {
    preset.extensions ??= {};
    preset.extensions.baibaiToolkit = {
        ...preset.extensions.baibaiToolkit,
        presetPromptGroups: serializeGroups(data),
        presetPromptFavorites: serializeFavorites(data),
    };
}

const globalOrderId = 100001;

function ordering(preset) {
    const buckets = (preset.prompt_order ?? []).filter(bucket => Array.isArray(bucket?.order));
    const primary = buckets.find(bucket => String(bucket.character_id) === String(globalOrderId)) ?? buckets[0];
    return { buckets, primary };
}

export function planGroupTransfer(source, target, groupId, move, makeId = () => crypto.randomUUID()) {
    const incoming = structuredClone(source);
    const outgoing = structuredClone(target);
    const from = readGroupData(incoming.extensions);
    const to = readGroupData(outgoing.extensions);
    const group = from.groups.find(item => item.id === groupId);
    if (!group) throw new Error('源预设里找不到这个分组，请重新选择。');
    if (!Array.isArray(incoming.prompts) || !Array.isArray(outgoing.prompts)) throw new Error('两个预设都需要是聊天补全预设。');

    const promptById = new Map(incoming.prompts.map(prompt => [prompt.identifier, prompt]));
    const fromOrder = ordering(incoming);
    const ids = [...new Set([
        ...(fromOrder.primary?.order ?? []).map(entry => entry.identifier),
        ...fromOrder.buckets.flatMap(bucket => bucket.order.map(entry => entry.identifier)),
        ...from.members.keys(),
    ])].filter(id => from.members.get(id) === groupId && promptById.has(id));
    const transferable = ids.filter(id => {
        const prompt = promptById.get(id);
        return !prompt.system_prompt && !prompt.marker;
    });
    if (!transferable.length) throw new Error('该分组里没有可转移的自定义条目。');

    const occupied = new Set(outgoing.prompts.map(prompt => prompt.identifier));
    const toOrder = ordering(outgoing);
    // Detached entries still occupy their identifiers, as do dangling prompt-order references.
    for (const bucket of toOrder.buckets) for (const entry of bucket.order) occupied.add(entry.identifier);
    const newIds = new Map();
    for (const oldId of transferable) {
        let id = oldId;
        while (occupied.has(id)) id = makeId();
        occupied.add(id);
        newIds.set(oldId, id);
        outgoing.prompts.push({ ...promptById.get(oldId), identifier: id });
    }

    if (!toOrder.buckets.length) {
        const blank = { character_id: globalOrderId, order: [] };
        outgoing.prompt_order = [blank];
        toOrder.buckets.push(blank);
    }
    for (const bucket of toOrder.buckets) {
        const fromBucket = fromOrder.buckets.find(value => String(value.character_id) === String(bucket.character_id)) ?? fromOrder.primary;
        const originalOrder = fromBucket?.order ?? [];
        for (const item of originalOrder) {
            const identifier = newIds.get(item.identifier);
            if (identifier && !bucket.order.some(row => row.identifier === identifier)) bucket.order.push({ ...item, identifier });
        }
    }

    const groupNameSet = new Set(to.groups.map(item => item.name));
    let newName = group.name;
    for (let suffix = 2; groupNameSet.has(newName); suffix++) newName = `${group.name}（${suffix}）`;
    const groupIds = new Set(to.groups.map(item => item.id));
    let newGroupId = groupId;
    while (groupIds.has(newGroupId)) newGroupId = makeId();
    to.groups.push({ ...group, id: newGroupId, name: newName, order: to.groups.length });
    for (const [oldId, newId] of newIds) {
        to.members.set(newId, newGroupId);
        if (from.favorites.includes(oldId)) to.favorites.push(newId);
    }
    applyGroupData(outgoing, to);

    if (move) {
        for (const id of transferable) from.members.delete(id);
        if (![...from.members.values()].includes(groupId)) from.groups = from.groups.filter(item => item.id !== groupId);
        from.favorites = from.favorites.filter(id => !newIds.has(id));
        incoming.prompts = incoming.prompts.filter(prompt => !newIds.has(prompt.identifier));
        for (const bucket of fromOrder.buckets) bucket.order = bucket.order.filter(entry => !newIds.has(entry.identifier));
        applyGroupData(incoming, from);
    }
    return { source: incoming, target: outgoing, count: newIds.size, skipped: ids.length - newIds.size };
}
