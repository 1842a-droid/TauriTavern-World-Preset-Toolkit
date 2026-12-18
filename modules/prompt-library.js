import { storage } from './backups.js?v=1.8.0';
import { isPresetReady } from './preset-state.js?v=1.8.0';
import { favoritesPath, readGroupData, serializeFavorites } from './group-data.js';
import { button, element, notify, select, text } from './ui.js?v=1.8.0';

const libraryKey = (name, id) => JSON.stringify([name, id]);

export function readLibrarySource(manager, name) {
    const stored = manager.getCompletionPresetByName(name);
    if (!stored || !isPresetReady(manager, name)) return stored;
    const live = manager.getPresetList().settings;
    return { ...stored, prompts: live.prompts ?? stored.prompts, prompt_order: live.prompt_order ?? stored.prompt_order,
        extensions: { ...stored.extensions, ...live.extensions, baibaiToolkit: { ...stored.extensions?.baibaiToolkit, ...live.extensions?.baibaiToolkit } } };
}

export async function writeLibrarySnapshot(source, prompt, favorite) {
    const id = libraryKey(source, prompt.identifier);
    await storage('library', favorite ? ['put', { id, source, prompt: structuredClone(prompt) }] : ['delete', id]);
    document.dispatchEvent(new Event('wpt-library-changed'));
    window.dispatchEvent(new CustomEvent('pt:favorites-changed', { detail: { adapterId: 'preset', containerName: source } }));
}

export async function setLibraryFavorite(manager, name, identifier, enabled) {
    const preset = readLibrarySource(manager, name);
    const prompt = preset?.prompts?.find(row => row.identifier === identifier);
    if (!prompt) throw new Error('源预设中找不到该条目。');
    const data = readGroupData(preset.extensions);
    if (data.favorites.includes(identifier) !== enabled) {
        data.favorites = enabled ? [...data.favorites, identifier] : data.favorites.filter(id => id !== identifier);
        await manager.writePresetExtensionField({ name, path: favoritesPath, value: serializeFavorites(data) });
    }
    await writeLibrarySnapshot(name, prompt, enabled);
}

export async function listLibrary(manager) {
    const stored = await storage('library', ['getAll']);
    const records = new Map(stored.map(record => [record.id, record]));
    const names = manager?.getPresetList()?.preset_names ?? [];
    for (const source of Array.isArray(names) ? names : Object.keys(names)) {
        const preset = readLibrarySource(manager, source);
        const favorites = new Set(readGroupData(preset?.extensions).favorites);
        if (!favorites.size) continue;
        for (const prompt of preset.prompts ?? []) {
            if (!favorites.has(prompt.identifier)) continue;
            const id = libraryKey(source, prompt.identifier);
            records.set(id, { id, source, prompt });
        }
    }
    return [...records.values()];
}

export async function removeLibraryRecord(manager, record) {
    if (record.source && readLibrarySource(manager, record.source)?.prompts?.some(row => row.identifier === record.prompt.identifier)) {
        await setLibraryFavorite(manager, record.source, record.prompt.identifier, false);
    } else {
        await storage('library', ['delete', record.id]);
        document.dispatchEvent(new Event('wpt-library-changed'));
    }
}

export function appendLibraryEntries(target, records, characterId = 100001) {
    if (!Array.isArray(target?.prompts) || !Array.isArray(target.prompt_order)) throw new Error('请选择聊天补全预设。');
    if (records.some(record => record.prompt.marker || record.prompt.system_prompt)) throw new Error('酒馆内置条目无法作为自定义条目转移。');
    let bucket = target.prompt_order.find(bucket => String(bucket.character_id) === String(characterId));
    if (!bucket) {
        bucket = { character_id: characterId, order: [] };
        target.prompt_order.push(bucket);
    }
    for (const { prompt } of records) {
        const identifier = crypto.randomUUID();
        target.prompts.push({ ...structuredClone(prompt), identifier });
        bucket.order.push({ identifier, enabled: false });
    }
}

export async function updateSavedPreset(ctx, manager, name, data) {
    const { presets, preset_names: names } = manager.getPresetList();
    const index = Array.isArray(names) ? names.indexOf(name) : names[name];
    if (Number.isInteger(index) && index >= 0) presets[index] = data;
    if (!isPresetReady(manager, name)) return;
    const { promptManager } = await import('/scripts/openai.js');
    if (!isPresetReady(manager, name)) return;
    const live = manager.getPresetList().settings;
    for (const key of ['extensions', 'prompts', 'prompt_order']) {
        live[key] = structuredClone(data[key]);
        if (promptManager?.serviceSettings) promptManager.serviceSettings[key] = live[key];
    }
    promptManager?.renderNowAndRefresh?.();
    ctx.saveSettingsDebounced();
}

export function libraryPreview(record) {
    return element('details', { className: 'wpt-library-preview' },
        element('summary', { textContent: record.prompt.name || '未命名条目' }),
        ...(record.source ? [text(record.source)] : []),
        element('pre', { className: 'wpt-preview', textContent: record.prompt.content || '（正文为空）' }));
}

export async function copyLibraryToPreset(ctx, manager, name, records) {
    const { promptManager } = await import('/scripts/openai.js');
    const target = structuredClone(readLibrarySource(manager, name));
    appendLibraryEntries(target, records, promptManager?.activeCharacter?.id);
    await manager.savePreset(name, target, { skipUpdate: true });
    await updateSavedPreset(ctx, manager, name, target);
}

export function mountLibraryTransfer(area, ctx, manager, modal) {
    const items = element('div', { className: 'wpt-stack' });
    const target = select([], '');
    target.setAttribute('aria-label', '收藏条目目标预设');
    const selected = new Set();
    let records = [];
    const copy = button('复制所选条目', async () => {
        const entries = records.filter(record => selected.has(record.id));
        if (!entries.length || !target.value) throw new Error('请选择条目和目标预设。');
        await copyLibraryToPreset(ctx, manager, target.value, entries);
        selected.clear();
        modal.querySelector('#load-entries')?.click();
        await refresh();
        notify(`已复制 ${entries.length} 条到目标预设`);
    });
    const panel = element('details', { className: 'wpt-group-transfer wpt-library-transfer' },
        element('summary', { textContent: '从全局库转移收藏条目' }), items,
        element('div', { className: 'wpt-controls' }, target, copy));
    let generation = 0;
    async function refresh() {
        if (!panel.open) return;
        const version = ++generation;
        const loaded = await listLibrary(manager);
        if (version !== generation || !panel.open || !panel.isConnected) return;
        records = loaded;
        const names = manager.getPresetList().preset_names;
        const previous = target.value || modal.querySelector('#right-preset')?.value || manager.getSelectedPresetName();
        target.replaceChildren(...(Array.isArray(names) ? names : Object.keys(names)).map(name => element('option', { textContent: name, value: name })));
        target.value = previous;
        items.replaceChildren(...(records.length ? records.map(record => {
            const box = element('input', { type: 'checkbox', checked: selected.has(record.id), disabled: Boolean(record.prompt.marker || record.prompt.system_prompt) });
            box.setAttribute('aria-label', `选择${record.prompt.name}`);
            box.onchange = () => box.checked ? selected.add(record.id) : selected.delete(record.id);
            return element('div', { className: 'wpt-record' }, box, libraryPreview(record));
        }) : [text('点预设条目的星星即可收藏。')]));
    }
    const reload = () => refresh().catch(error => notify(error.message, 'error'));
    panel.addEventListener('toggle', reload);
    area.append(panel);
}
