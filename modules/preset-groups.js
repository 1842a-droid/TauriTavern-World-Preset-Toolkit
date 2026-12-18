import { readGroupData, serializeFavorites, serializeGroups } from './group-data.js';
import { isPresetReady, movePromptRows, withPromptOrder } from './preset-state.js?v=1.8.0';
import { writeLibrarySnapshot } from './prompt-library.js?v=1.8.0';
import { getPresetListView } from './preset-list-host.js?v=1.8.0';
import { button, element, notify, select, setText } from './ui.js?v=1.8.0';

const rowSelector = ':scope > li[data-pm-identifier]';
const orderId = row => row.dataset.pmIdentifier;
const normalized = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase();

function icon(name) {
    return element('span', { ariaHidden: 'true', className: `fa-solid fa-${name}` });
}

function iconButton(name, label, action) {
    const control = button('', action, label);
    control.className = 'wpt-icon-button';
    control.setAttribute('aria-label', label);
    control.append(icon(name));
    return control;
}

function setIconLabel(control, name, label) {
    const icon = control.firstElementChild;
    const className = `fa-solid fa-${name}`;
    if (icon.className !== className) icon.className = className;
    setAttribute(control, 'aria-label', label);
    if (control.title !== label) control.title = label;
}

function setAttribute(node, name, value) {
    if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function setHidden(node, hidden) {
    if (node.hidden !== hidden) node.hidden = hidden;
}

export function createPresetGroups(ctx, settings, getPM, openLibrary) {
    const metadataByName = new Map();
    const controls = new WeakMap();
    const headers = new WeakMap();
    const hooked = new WeakSet();
    const getManager = () => ctx.getPresetManager?.('openai');
    let lastPreset;
    let writeQueue = Promise.resolve();
    let query = '';
    let cached;
    let foreign = false;
    let openActions;
    let rangeStart;
    let rangeMenu;
    let previousTap;
    const pendingFolds = new Map();
    const foldTimers = new Map();
    const searchFolds = new Set();
    const searchCache = new WeakMap();
    let searchFrame;

    // Keep automatic form saves and drops on the same queue as group writes.
    // skipUpdate avoids TT re-selecting the preset and resetting the editor.
    function saveChange(name, change) {
        const manager = getManager();
        const task = writeQueue.catch(() => {}).then(async () => {
            const stored = manager.getCompletionPresetByName(name);
            if (!stored) throw new Error('预设已删除或改名。');
            const draft = change(stored);
            await manager.savePreset(name, draft, { skipUpdate: true });
            const latest = manager.getCompletionPresetByName(name);
            if (latest) Object.assign(latest, draft);
            cached = null;
        });
        writeQueue = task;
        return task;
    }

    function saveEdited(name, snapshot) {
        const original = getManager().getCompletionPresetByName(name)?.extensions?.baibaiToolkit;
        return saveChange(name, stored => {
            // A rename, fold or reassignment may have finished while waiting.
            const latest = stored.extensions?.baibaiToolkit;
            if (latest && latest !== original) {
                snapshot.extensions.baibaiToolkit = { ...snapshot.extensions.baibaiToolkit, ...latest };
            }
            return snapshot;
        });
    }

    function queueFoldSave(name) {
        clearTimeout(foldTimers.get(name));
        foldTimers.delete(name);
        const batch = pendingFolds.get(name);
        if (!batch?.size) return;
        const changes = new Map(batch);
        const save = async () => {
            const manager = getManager();
            const stored = manager?.getCompletionPresetByName(name);
            if (!stored) return;
            const data = read(name);
            const groups = data.groups.map(group => changes.has(group.id) ? { ...group, collapsed: changes.get(group.id).collapsed } : group);
            if (!groups.some((group, i) => group.collapsed !== data.groups[i].collapsed)) return;
            const field = serializeGroups({ ...data, groups });
            const merge = extensions => ({ ...extensions, baibaiToolkit: { ...extensions?.baibaiToolkit, presetPromptGroups: field } });
            // The save endpoint expects a preset. Reuse the persisted prompt arrays without copying or modifying them.
            await manager.savePreset(name, { ...stored, extensions: merge(stored.extensions) }, { skipUpdate: true });
            const latest = manager.getCompletionPresetByName(name);
            if (latest) latest.extensions = merge(latest.extensions);
            if (isPresetReady(manager, name)) {
                const live = manager.getPresetList().settings;
                live.extensions = merge(live.extensions);
                const pm = getPM();
                if (pm?.serviceSettings) pm.serviceSettings.extensions = live.extensions;
                ctx.saveSettingsDebounced();
            }
            cached = null;
        };
        writeQueue = writeQueue.catch(() => {}).then(save).then(() => finish(false), error => {
            notify(error.message || '分组展开状态保存失败', 'error');
            finish(true);
        });
        function finish(failed) {
            const pending = pendingFolds.get(name);
            if (!pending) return;
            for (const [id, value] of changes) if (pending.get(id) === value) pending.delete(id);
            if (!pending.size) pendingFolds.delete(name);
            if (failed && getManager()?.getSelectedPresetName() === name) refresh();
        }
    }
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) for (const name of foldTimers.keys()) queueFoldSave(name);
    });

    function read(name = getManager()?.getSelectedPresetName()) {
        if (metadataByName.has(name)) return metadataByName.get(name);
        const manager = getManager();
        if (!name || !manager) return readGroupData(null);
        const live = isPresetReady(manager, name) && manager.readPresetExtensionField?.({ name, path: '' });
        const stored = manager.getCompletionPresetByName?.(name)?.extensions;
        const baibai = { ...stored?.baibaiToolkit, ...live?.baibaiToolkit };
        const legacy = live?.worldPresetToolkit ?? stored?.worldPresetToolkit;
        const { presetPromptGroups: groups, presetPromptFavorites: favorites } = baibai;
        if (cached?.name === name && cached.groups === groups && cached.favorites === favorites && cached.legacy === legacy) return cached.data;
        const data = readGroupData({ baibaiToolkit: baibai, worldPresetToolkit: legacy });
        cached = { name, groups, favorites, legacy, data };
        return data;
    }

    function edit(change, { entries = false, refreshPrompt = false, expectedName } = {}) {
        const manager = getManager();
        const name = expectedName ?? manager?.getSelectedPresetName();
        if (!name) throw new Error('请先选择聊天补全预设。');
        const task = writeQueue.catch(() => {}).then(async () => {
            if (!isPresetReady(manager, name)) throw new Error('预设尚未加载完整，未保存修改。');
            const data = structuredClone(read(name));
            const stored = manager.getCompletionPresetByName?.(name);
            const liveSettings = manager.getPresetList().settings;
            if (!stored || !liveSettings) throw new Error('请先保存这个预设。');
            const draft = structuredClone(stored);
            if (entries) {
                const runtime = getPM()?.serviceSettings ?? liveSettings;
                draft.prompts = structuredClone(runtime.prompts);
                draft.prompt_order = structuredClone(runtime.prompt_order);
                if (!Array.isArray(draft.prompts) || !Array.isArray(draft.prompt_order)) throw new Error('请先打开聊天补全的预设列表。');
            }
            if (change(data, draft) === false) return;
            const merge = extensions => ({
                ...extensions,
                baibaiToolkit: {
                    ...extensions?.baibaiToolkit,
                    presetPromptGroups: serializeGroups(data),
                    presetPromptFavorites: serializeFavorites(data),
                },
            });
            draft.extensions = merge(stored.extensions);
            metadataByName.set(name, data);
            refresh();
            try {
                await manager.savePreset(name, draft, { skipUpdate: true });
                const { presets, preset_names: names } = manager.getPresetList();
                const index = Array.isArray(names) ? names.indexOf(name) : names[name];
                if (Number.isInteger(index) && index >= 0) presets[index] = draft;
                if (isPresetReady(manager, name)) {
                    liveSettings.extensions = merge(liveSettings.extensions);
                    const pm = getPM();
                    if (pm?.serviceSettings) pm.serviceSettings.extensions = liveSettings.extensions;
                    if (entries) {
                        for (const key of ['prompts', 'prompt_order']) {
                            liveSettings[key] = structuredClone(draft[key]);
                            if (pm?.serviceSettings) pm.serviceSettings[key] = liveSettings[key];
                        }
                        pm?.renderNowAndRefresh?.();
                    } else if (refreshPrompt) pm?.renderDebounced?.();
                    ctx.saveSettingsDebounced();
                }
            } finally {
                metadataByName.delete(name);
                refresh();
            }
        });
        writeQueue = task;
        return task;
    }

    function installGate(pm) {
        if (!pm?.getPromptCollection || hooked.has(pm)) return;
        hooked.add(pm);
        let lastGate;
        let activeGate;
        function getGate() {
            const data = read();
            if (lastGate?.data !== data) {
                const muted = new Set(data.groups.filter(group => !group.enabled).map(group => group.id));
                lastGate = { data, muted };
            }
            return lastGate;
        }
        const original = pm.getPromptCollection;
        pm.getPromptCollection = function (...args) {
            if (!settings.promptTools || foreign || !this.activeCharacter) return original.apply(this, args);
            const gate = getGate();
            const entries = gate.muted.size ? this.getPromptOrderForCharacter(this.activeCharacter)
                .filter(entry => entry.enabled && gate.muted.has(gate.data.members.get(entry.identifier))) : [];
            // Native collection may call isPromptDisabledForActiveCharacter for every row.
            // Reuse the same read for this call only, including nested calls and exceptions.
            const previous = activeGate;
            activeGate = gate;
            for (const entry of entries) entry.enabled = false;
            try { return original.apply(this, args); }
            finally {
                activeGate = previous;
                for (const entry of entries) entry.enabled = true;
            }
        };
        if (!pm.isPromptDisabledForActiveCharacter) return;
        const isDisabled = pm.isPromptDisabledForActiveCharacter;
        pm.isPromptDisabledForActiveCharacter = function (id) {
            if (settings.promptTools && !foreign) {
                const { data, muted } = activeGate ?? getGate();
                if (muted.has(data.members.get(id))) return true;
            }
            return isDisabled.call(this, id);
        };
    }

    function refresh() {
        const view = getPresetListView(getPM(), ctx);
        if (view.list) render(view.list, view.foreign);
    }

    function render(list, foreignLayout = false, filterOnly = false) {
        foreign = foreignLayout;
        const host = list.closest('#completion_prompt_manager');
        if (!host) return;
        const manager = getManager();
        const presetName = manager?.getSelectedPresetName();
        const pm = getPM();
        installGate(pm);
        let state = headers.get(list);
        if (!state) {
            state = { rows: new Map(), favoriteRows: new Map(), favorites: null, toolbar: null };
            headers.set(list, state);
        }
        if (!settings.promptTools || !presetName || foreign) {
            closeActions();
            if (rangeMenu) closeRangeMenu();
            host.querySelector('.wpt-prompt-toolbar')?.remove();
            host.querySelectorAll('.wpt-stale-group-header').forEach(node => node.classList.remove('wpt-stale-group-header'));
            for (const group of state.rows.values()) group.element.remove();
            state.rows.clear();
            state.favorites?.remove();
            state.favorites = null;
            state.favoriteRows.clear();
            const changed = list.classList.contains('wpt-group-view');
            list.classList.toggle('wpt-group-view', false);
            list.classList.toggle('wpt-group-filtered', false);
            // A native-only list has no row attributes to reset on subsequent updates.
            if (changed || list.querySelector('.wpt-row-extra, [data-wpt-group], .wpt-group-entry, .wpt-hidden')) {
                for (const row of list.querySelectorAll(rowSelector)) {
                    const previous = controls.get(row);
                    previous?.controls.remove();
                    previous?.editAction?.classList.remove('wpt-native-action-hidden');
                    controls.delete(row);
                    row.classList.remove('wpt-hidden', 'wpt-group-disabled', 'wpt-group-entry', 'wpt-actions-open');
                    row.style.removeProperty('order');
                    delete row.dataset.wptGroup;
                }
            }
            if (foreign) host.querySelectorAll('.wpt-group-header, .wpt-favorite-group, .wpt-row-extra').forEach(node => node.remove());
            if (changed) document.dispatchEvent(new Event('wpt-preset-layout'));
            return;
        }
        const data = read(presetName);
        const rows = Array.from(list.querySelectorAll(rowSelector));
        if (lastPreset !== presetName) {
            closeActions();
            closeRangeMenu();
            rangeStart = null;
            searchFolds.clear();
            query = '';
            lastPreset = presetName;
        }
        let toolbar = state.toolbar;
        if (!filterOnly) {
            for (const node of host.querySelectorAll('.wpt-prompt-toolbar')) if (node !== toolbar) node.remove();
        }
        if (!toolbar?.isConnected) {
            const search = element('input', { className: 'text_pole', type: 'search', placeholder: '搜索预设条目' });
            search.setAttribute('aria-label', '搜索预设条目');
            search.addEventListener('input', () => {
                query = search.value;
                searchFolds.clear();
                cancelAnimationFrame(searchFrame);
                searchFrame = requestAnimationFrame(() => {
                    // Typing changes visibility only. The host observer handles actual row replacements.
                    if (list.isConnected && toolbar.isConnected && !foreign) render(list, false, true);
                    else refresh();
                });
            });
            const add = iconButton('folder-plus', '新建分组', () => manageGroups());
            const library = iconButton('database', '打开全局库', openLibrary);
            state.result = element('small', { className: 'wpt-search-result', ariaLive: 'polite', hidden: true });
            toolbar = element('div', { className: 'wpt-controls wpt-prompt-toolbar' }, search, state.result, add, library);
            list.before(toolbar);
            state.toolbar = toolbar;
        }
        const search = toolbar.querySelector('input');
        if (search.value !== query) search.value = query;
        const term = normalized(query.trim());
        const byId = new Map(rows.map(row => [orderId(row), row]));
        const favorites = !filterOnly && new Set(data.favorites);
        const searchPrompts = term && new Map((pm?.serviceSettings?.prompts ?? []).map(prompt => [prompt.identifier, prompt]));
        const searchMatches = term ? new Set() : null;
        const entries = new Map((pm?.activeCharacter ? pm.getPromptOrderForCharacter(pm.activeCharacter) : []).map(entry => [entry.identifier, entry]));
        const groupFolds = pendingFolds.get(presetName);
        const byGroup = new Map(data.groups.map((group, i) => [group.id, {
            group, anchor: rows.length + i, count: 0, enabled: 0, match: 0, matchedRows: [],
            collapsed: term ? searchFolds.has(group.id) : groupFolds?.get(group.id)?.collapsed ?? group.collapsed,
        }]));
        // Anchor the card to its first member in the host list. Empty groups follow all entries.
        rows.forEach((row, index) => {
            const info = byGroup.get(data.members.get(orderId(row)));
            if (info) info.anchor = Math.min(index, info.anchor);
        });
        if (!list.classList.contains('wpt-group-view')) {
            list.classList.add('wpt-group-view');
            document.dispatchEvent(new Event('wpt-preset-layout'));
        }
        list.classList.toggle('wpt-group-filtered', Boolean(term));
        for (const [index, row] of rows.entries()) {
            const id = orderId(row);
            const prompt = term && (searchPrompts.get(id) ?? pm?.getPromptById(id));
            let matches = !term;
            if (term && prompt) {
                let cache = searchCache.get(prompt);
                if (!cache || cache.name !== prompt.name || cache.content !== prompt.content) {
                    cache = { name: prompt.name, content: prompt.content, text: normalized(`${prompt.name ?? ''}\n${prompt.content ?? ''}`) };
                    searchCache.set(prompt, cache);
                }
                matches = cache.text.includes(term);
            } else if (term) matches = normalized(row.querySelector('[data-pm-name]')?.dataset.pmName).includes(term);
            if (matches) searchMatches?.add(id);
            const info = byGroup.get(data.members.get(id));
            if (info) {
                info.count++;
                if (entries.get(id)?.enabled ?? !row.classList.contains('completion_prompt_manager_prompt_disabled')) info.enabled++;
                if (matches) { info.match++; info.matchedRows.push(row); }
                if (row.dataset.wptGroup !== info.group.id) row.dataset.wptGroup = info.group.id;
            } else if (row.hasAttribute('data-wpt-group')) delete row.dataset.wptGroup;
            const position = String((info?.anchor ?? index) * 2 + 3);
            if (row.style.order !== position) row.style.order = position;
            row.classList.toggle('wpt-hidden', !matches || Boolean(info?.collapsed));
            row.classList.toggle('wpt-group-disabled', info?.group.enabled === false);
            row.classList.toggle('wpt-group-entry', Boolean(info));
            if (!filterOnly) renderRowControls(row, id, favorites.has(id));
        }
        setHidden(state.result, !term);
        if (term) setText(state.result, searchMatches.size ? `${searchMatches.size} / ${rows.length}` : '无匹配');
        for (const [id, header] of state.rows) {
            if (!byGroup.has(id) || header.element.parentElement !== list) {
                header.element.remove();
                state.rows.delete(id);
            }
        }
        // Mobile redraws can restore serialized HTML, including our data attributes but no listeners.
        if (!filterOnly) {
            for (const node of host.querySelectorAll('.wpt-group-header')) {
                if (state.rows.get(node.dataset.wptGroupHeader)?.element !== node) node.remove();
            }
            for (const node of host.querySelectorAll('.wpt-favorite-group')) if (node !== state.favorites) node.remove();
            suppressCachedCards(host, list, data.groups);
        }
        // TT 2.5 reconciles everything after the separator as native prompt rows.
        // Keep our controls before it. Flex order places them beside their members.
        const separator = list.querySelector(':scope > .completion_prompt_manager_list_separator');
        for (const { group, anchor, count, enabled, match, matchedRows, collapsed } of byGroup.values()) {
            let header = state.rows.get(group.id);
            if (!header) {
                header = makeGroupHeader(group.id);
                list.insertBefore(header.element, separator);
                state.rows.set(group.id, header);
            }
            const position = String(anchor * 2 + 2);
            if (header.element.style.order !== position) header.element.style.order = position;
            header.element.classList.toggle('wpt-empty-group', !count);
            setHidden(header.element, Boolean(term && !match));
            header.element.classList.toggle('wpt-group-disabled', !group.enabled);
            setText(header.label, group.name);
            setText(header.count, `(${enabled}/${count})`);
            header.matchedRows = matchedRows;
            header.chevron.classList.toggle('wpt-open', !collapsed);
            setAttribute(header.open, 'aria-expanded', String(!collapsed));
            setIconLabel(header.toggle, group.enabled ? 'toggle-on' : 'toggle-off', group.enabled ? '关闭整组' : '开启整组');
            setAttribute(header.toggle, 'aria-pressed', String(group.enabled));
        }
        renderFavorites(list, state, data, byId, searchMatches, separator);
    }

    function suppressCachedCards(host, list, groups) {
        // Some mobile layouts restore the card as plain markup outside the managed UL.
        // Match the complete group signature so an ordinary prompt with the same name survives.
        const names = new Set(groups.map(group => group.name.replace(/\s+/g, '')));
        if (!names.size) return;
        const selector = '.fa-trash, .fa-trash-can, [data-icon="trash"], [data-icon="trash-can"]';
        // Skip the entire subtree of each known row instead of inspecting all its buttons and icons.
        function* candidateIcons(container) {
            for (let child = container.firstElementChild; child; child = child.nextElementSibling) {
                if (child.hasAttribute('data-pm-identifier') || child.classList.contains('wpt-group-header')
                    || child.classList.contains('wpt-favorite-group')) continue;
                if (child.contains(list)) yield* candidateIcons(child);
                else {
                    if (child.matches(selector)) yield child;
                    yield* child.querySelectorAll(selector);
                }
            }
        }
        for (const icon of candidateIcons(host)) {
            if (icon.closest('[data-pm-identifier], .wpt-group-header, .wpt-stale-group-header')) continue;
            for (let card = icon.parentElement; card && card !== host && card !== list; card = card.parentElement) {
                if (card.contains(list) || card.querySelector('li[data-pm-identifier], .wpt-group-header')) break;
                const match = card.textContent.replace(/\s+/g, '').match(/^(.+?)[(（]\d+\/\d+[)）]$/);
                if (!match || !names.has(match[1])) continue;
                if (!card.querySelector('.fa-pencil, .fa-pen, [data-icon="pencil"], [data-icon="pen"]')) continue;
                card.classList.add('wpt-stale-group-header');
                break;
            }
        }
    }

    function makeGroupHeader(id) {
        const mutate = (action, options) => () => edit(meta => {
            const group = meta.groups.find(item => item.id === id);
            if (!group) return false;
            return action(group, meta);
        }, options);
        const chevron = icon('chevron-right');
        chevron.classList.add('wpt-group-chevron');
        const label = element('strong');
        const count = element('small', { className: 'wpt-group-count' });
        const open = button('', () => {
            const name = getManager()?.getSelectedPresetName();
            if (!name || name !== lastPreset) return;
            const collapsed = open.getAttribute('aria-expanded') === 'true';
            chevron.classList.toggle('wpt-open', !collapsed);
            open.setAttribute('aria-expanded', String(!collapsed));
            for (const row of header.matchedRows) row.classList.toggle('wpt-hidden', collapsed);
            if (query.trim()) {
                if (collapsed) searchFolds.add(id);
                else searchFolds.delete(id);
                return;
            }
            if (!pendingFolds.has(name)) pendingFolds.set(name, new Map());
            pendingFolds.get(name).set(id, { collapsed });
            clearTimeout(foldTimers.get(name));
            foldTimers.set(name, setTimeout(() => queueFoldSave(name), 400));
        });
        open.className = 'wpt-group-title';
        open.append(chevron, label, count);
        const toggle = iconButton('toggle-on', '关闭整组', mutate(group => { group.enabled = !group.enabled; }, { refreshPrompt: true }));
        const rename = iconButton('pencil', '重命名分组', async () => {
            const current = read().groups.find(item => item.id === id);
            if (!current) return;
            const expectedName = getManager()?.getSelectedPresetName();
            const name = await inputName('重命名分组', current.name);
            if (!name || name === current.name) return;
            await mutate((group, data) => {
                if (data.groups.some(item => item !== group && item.name === name)) throw new Error('分组名称已存在。');
                group.name = name;
            }, { expectedName })();
        });
        const remove = iconButton('trash-can', '解散分组', async () => {
            const current = read().groups.find(item => item.id === id);
            if (!current) return;
            const expectedName = getManager()?.getSelectedPresetName();
            if (!await confirmAction(`解散「${current.name}」？组内条目会回到未分组列表。`)) return;
            await mutate((group, data) => {
                data.groups = data.groups.filter(item => item.id !== group.id);
                data.members = new Map([...data.members].filter(([, groupId]) => groupId !== group.id));
            }, { expectedName, refreshPrompt: true })();
        });
        const handle = element('span', { className: 'drag-handle wpt-group-handle', title: '拖动整组', textContent: '☰' });
        const groupRow = element('li', { className: 'wpt-group-header' }, handle, open,
            element('div', { className: 'wpt-group-buttons' }, toggle, rename, remove));
        groupRow.dataset.wptGroupHeader = id;
        const header = { open, toggle, chevron, count, label, element: groupRow, matchedRows: [] };
        return header;
    }

    function renderRowControls(row, id, isFavorite) {
        let state = controls.get(row);
        const parent = state && row.contains(state.controls)
            ? state.controls.parentElement : row.querySelector('.prompt_manager_prompt_controls');
        if (!parent) return;
        const nativeEdit = state?.editAction && parent.contains(state.editAction)
            ? state.editAction : parent.querySelector('.prompt-manager-edit-action');
        if (!state || state.id !== id || state.controls.parentElement !== parent || state.editAction !== nativeEdit) {
            if (openActions && openActions === state) closeActions();
            row.classList.remove('wpt-actions-open');
            state?.controls.remove();
            parent.querySelectorAll('.wpt-row-extra').forEach(node => node.remove());
            const favorite = iconButton('star', '取消收藏', () => toggleFavorite(id));
            favorite.classList.add('wpt-row-favorite', 'wpt-starred');
            const more = iconButton('ellipsis', '更多操作', () => {
                if (openActions === state) return closeActions();
                closeActions();
                if (!state.actions) {
                    Object.assign(state, createRowActions(id, nativeEdit));
                    state.controls.append(state.actions);
                }
                syncMenu(state, id);
                openActions = state;
                setActionsOpen(state, true);
                state.actions.querySelector('button:not([hidden])')?.focus({ preventScroll: true });
            });
            const extras = element('span', { className: 'wpt-row-extra' }, favorite, more);
            more.setAttribute('aria-expanded', 'false');
            parent.prepend(extras);
            state = { id, controls: extras, more, favorite, editAction: nativeEdit, isFavorite: false };
            controls.set(row, state);
        }
        nativeEdit?.classList.toggle('wpt-native-action-hidden', settings.promptEditInMenu);
        state.isFavorite = isFavorite;
        setHidden(state.favorite, !state.isFavorite || openActions === state);
        if (openActions === state) syncMenu(state, id);
    }

    function createRowActions(id, nativeEdit) {
        const wrap = action => async () => {
            closeActions();
            await action();
        };
        const star = iconButton('star', '收藏', wrap(() => toggleFavorite(id)));
        const add = iconButton('database', '添加到全局库', wrap(() => addToLibrary(id)));
        const trash = iconButton('trash-can', '删除条目', wrap(() => removeEntry(id)));
        trash.classList.add('wpt-destructive-icon');
        const copy = iconButton('copy', '复制条目', wrap(() => copyEntry(id)));
        const editProxy = nativeEdit ? iconButton('pencil', '编辑条目', wrap(() => nativeEdit.click())) : null;
        const actions = element('span', { className: 'wpt-row-actions', hidden: true }, star, add, trash, copy, ...(editProxy ? [editProxy] : []));
        return { actions, star, trash, editProxy };
    }

    function syncMenu(state, id) {
        const pm = getPM();
        const prompt = pm?.getPromptById(id);
        setHidden(state.trash, !prompt || !(pm.isPromptDeletionAllowed?.(prompt) ?? (!prompt.system_prompt && !prompt.marker)));
        state.star.classList.toggle('wpt-starred', state.isFavorite);
        setIconLabel(state.star, 'star', state.isFavorite ? '取消收藏' : '收藏');
        if (state.editProxy) setHidden(state.editProxy, !settings.promptEditInMenu);
    }

    function setActionsOpen(state, show) {
        state.actions.hidden = !show;
        state.more.hidden = show;
        state.more.setAttribute('aria-expanded', String(show));
        state.controls.closest('li')?.classList.toggle('wpt-actions-open', show);
        if (show) state.favorite.hidden = true;
        else state.favorite.hidden = !state.isFavorite;
    }

    function closeActions(restoreFocus = false) {
        if (!openActions) return;
        const old = openActions;
        openActions = null;
        setActionsOpen(old, false);
        if (restoreFocus && old.more.isConnected) old.more.focus({ preventScroll: true });
    }

    function closeRangeMenu() {
        rangeMenu?.remove();
        rangeMenu = null;
        previousTap = null;
    }

    function showRangeMenu(row, x, y) {
        closeActions();
        closeRangeMenu();
        const id = orderId(row);
        const name = lastPreset;
        const character = getPM()?.activeCharacter?.id;
        const action = (label, fn) => button(label, () => {
            closeRangeMenu();
            if (!row.isConnected || name !== getManager()?.getSelectedPresetName() || character !== getPM()?.activeCharacter?.id) return;
            return fn();
        });
        const start = action('设为分组开始', () => {
            rangeStart = { id, name, character };
            notify('已标记起点，请双击末条的空白处选择「设为分组结束」。');
        });
        const end = action('设为分组结束', () => finishRange(id));
        end.disabled = !rangeStart || name !== rangeStart.name || character !== rangeStart.character;
        rangeMenu = element('div', { className: 'wpt-range-menu', role: 'group', ariaLabel: '条目分组' }, start, end,
            action('移动到分组', () => manageGroups(id)));
        if (rangeStart) rangeMenu.append(action('清除标记', () => { rangeStart = null; }));
        (row.closest('dialog[open]') ?? document.body).append(rangeMenu);
        const rect = rangeMenu.getBoundingClientRect();
        rangeMenu.style.left = Math.max(4, Math.min(x, innerWidth - rect.width - 4)) + 'px';
        rangeMenu.style.top = Math.max(4, Math.min(y, innerHeight - rect.height - 4)) + 'px';
        start.focus({ preventScroll: true });
    }

    // Count completed clicks so scrolling and drag releases do not select range endpoints.
    document.addEventListener('click', event => {
        if (rangeMenu?.contains(event.target)) return;
        if (rangeMenu) closeRangeMenu();
        const row = event.target.closest?.('#completion_prompt_manager_list.wpt-group-view > li[data-pm-identifier]');
        if (!row || event.target.closest('button, input, select, a, .drag-handle, .prompt_manager_prompt_controls, .completion_prompt_manager_prompt_name > *, .prompt_manager_prompt_tokens, [role="button"]')) {
            previousTap = null;
            return;
        }
        const now = performance.now();
        if (previousTap?.row === row && now - previousTap.time < 450
            && Math.hypot(event.clientX - previousTap.x, event.clientY - previousTap.y) < 24) {
            event.preventDefault();
            showRangeMenu(row, event.clientX, event.clientY);
        } else previousTap = { row, time: now, x: event.clientX, y: event.clientY };
    }, true);
    document.addEventListener('click', event => {
        if (openActions && !openActions.controls.contains(event.target)) closeActions();
    }, true);
    document.addEventListener('keydown', event => {
        if (rangeMenu && event.key === 'Escape') closeRangeMenu();
        if (openActions && event.key === 'Escape') {
            event.stopPropagation();
            closeActions(true);
        }
    }, true);

    async function toggleFavorite(id, enable) {
        const source = getManager()?.getSelectedPresetName();
        const prompt = getPM()?.getPromptById(id);
        if (!prompt || !source) throw new Error('找不到该条目。');
        const snapshot = structuredClone(prompt);
        let enabled;
        await edit(meta => {
            enabled = enable ?? !meta.favorites.includes(id);
            meta.favorites = meta.favorites.filter(item => item !== id);
            if (enabled) meta.favorites.push(id);
        }, { expectedName: source });
        await writeLibrarySnapshot(source, snapshot, enabled);
        notify(enabled ? '已收藏到全局库' : '已取消收藏');
    }

    async function addToLibrary(id) {
        await toggleFavorite(id, true);
    }

    function copyEntry(id) {
        const pm = getPM();
        const activeId = pm?.activeCharacter?.id;
        return edit((meta, draft) => {
            const index = draft.prompts.findIndex(prompt => prompt.identifier === id);
            const order = draft.prompt_order
                .find(bucket => String(bucket.character_id) === String(activeId))?.order
                ?? draft.prompt_order.find(bucket => bucket.order?.some(entry => entry.identifier === id))?.order;
            const orderIndex = order?.findIndex(entry => entry.identifier === id) ?? -1;
            if (index < 0 || orderIndex < 0) throw new Error('找不到该条目。');
            const source = draft.prompts[index];
            const identifier = crypto.randomUUID();
            const names = new Set(draft.prompts.map(item => item.name));
            let name = `${source.name}（副本）`;
            for (let n = 2; names.has(name); n++) name = `${source.name}（副本 ${n}）`;
            draft.prompts.splice(index + 1, 0, { ...structuredClone(source), name, identifier });
            order.splice(orderIndex + 1, 0, { ...order[orderIndex], identifier });
            if (meta.members.has(id)) meta.members.set(identifier, meta.members.get(id));
        }, { entries: true });
    }

    async function removeEntry(id) {
        const pm = getPM();
        const current = pm?.getPromptById(id);
        if (!current) throw new Error('找不到该条目。');
        const expectedName = getManager()?.getSelectedPresetName();
        if (!(pm.isPromptDeletionAllowed?.(current) ?? (!current.system_prompt && !current.marker))) return;
        if (!await confirmAction(`从此预设彻底删除「${current.name}」？`)) return;
        await edit((meta, draft) => {
            for (const bucket of draft.prompt_order) {
                if (Array.isArray(bucket.order)) bucket.order = bucket.order.filter(entry => entry.identifier !== id);
            }
            draft.prompts = draft.prompts.filter(value => value.identifier !== id);
            meta.members.delete(id);
            meta.favorites = meta.favorites.filter(value => value !== id);
        }, { entries: true, expectedName });
    }

    async function inputName(title, initial = '') {
        if (ctx.Popup?.show?.input) return (await ctx.Popup.show.input(title, '', initial))?.trim();
        return prompt(title, initial)?.trim();
    }

    async function confirmAction(message) {
        if (ctx.callGenericPopup && ctx.POPUP_TYPE) {
            return await ctx.callGenericPopup(element('p', { textContent: message }), ctx.POPUP_TYPE.CONFIRM) === 1;
        }
        return confirm(message);
    }

    async function manageGroups(id) {
        const expectedName = getManager()?.getSelectedPresetName();
        const data = read();
        let group = '';
        let title;
        if (id && data.groups.length && ctx.callGenericPopup && ctx.POPUP_TYPE) {
            const options = [['', '未分组'], ...data.groups.map(value => [value.id, value.name])];
            const picker = select(options, data.members.get(id) ?? '');
            picker.setAttribute('aria-label', '目标分组');
            const choice = await ctx.callGenericPopup(element('label', { className: 'wpt-field' },
                picker, element('span', { textContent: '移动到分组' })), ctx.POPUP_TYPE.CONFIRM, '', {
                okButton: '移动', cancelButton: '取消', customButtons: [{ text: '新建分组', result: 21 }],
            });
            if (choice === 1) group = picker.value;
            else if (choice === 21) title = await inputName('新建分组');
            else return;
            if (choice === 21 && !title) return;
        } else {
            title = await inputName('新建分组');
            if (!title) return;
        }
        await edit(meta => {
            if (title) {
                if (meta.groups.some(item => item.name === title)) throw new Error('分组名称已存在。');
                group = crypto.randomUUID();
                meta.groups.push({ id: group, name: title, collapsed: false, enabled: true });
            }
            if (id) {
                if (group) meta.members.set(id, group);
                else meta.members.delete(id);
            }
        }, { expectedName, refreshPrompt: Boolean(id) });
    }

    async function finishRange(id) {
        const start = rangeStart;
        const pm = getPM();
        if (!start || start.name !== lastPreset || start.character !== pm?.activeCharacter?.id) throw new Error('请重新选择分组起点。');
        const identifiers = () => pm.getPromptOrderForCharacter(pm.activeCharacter).map(row => row.identifier);
        const order = identifiers();
        const from = order.indexOf(start.id);
        const to = order.indexOf(id);
        if (from < 0 || to < 0) throw new Error('条目已变化，请重新选择起点。');
        const members = order.slice(Math.min(from, to), Math.max(from, to) + 1);
        const name = await inputName(`新建分组（含首尾共 ${members.length} 条）`);
        if (!name) return;
        await edit(meta => {
            if (start !== rangeStart || start.character !== pm.activeCharacter?.id || JSON.stringify(identifiers()) !== JSON.stringify(order)) throw new Error('条目顺序已变化，请重新选择起点。');
            if (meta.groups.some(group => group.name === name)) throw new Error('分组名称已存在。');
            const groupId = crypto.randomUUID();
            meta.groups.push({ id: groupId, name, enabled: true, collapsed: false });
            for (const identifier of members) meta.members.set(identifier, groupId);
        }, { expectedName: start.name, refreshPrompt: true });
        rangeStart = null;
        refresh();
    }

    function renderFavorites(list, state, data, byId, searchMatches, separator) {
        const matches = new Set(data.favorites.filter(id => byId.has(id) && (!searchMatches || searchMatches.has(id))));
        if (!matches.size) {
            state.favorites?.remove();
            return;
        }
        if (!state.favorites) {
            const toggle = button('', () => edit(meta => { meta.favoritesCollapsed = !meta.favoritesCollapsed; }));
            toggle.classList.add('wpt-group-title');
            state.favorites = element('li', { className: 'wpt-favorite-group' }, toggle, element('div', { className: 'wpt-favorite-rows' }));
        }
        if (state.favorites.parentElement !== list) list.insertBefore(state.favorites, separator);
        const toggle = state.favorites.firstElementChild;
        setText(toggle, `${data.favoritesCollapsed ? '▸' : '▾'} ★ 收藏 · ${matches.size}`);
        setAttribute(toggle, 'aria-expanded', String(!data.favoritesCollapsed));
        const body = state.favorites.lastElementChild;
        if (data.favoritesCollapsed) {
            if (body.firstChild) body.replaceChildren();
            state.favoriteRows.clear();
            return;
        }
        for (const [id, mirror] of state.favoriteRows) {
            if (!matches.has(id)) {
                mirror.line.remove();
                state.favoriteRows.delete(id);
            }
        }
        for (const id of matches) {
            const source = byId.get(id);
            let mirror = state.favoriteRows.get(id);
            if (!mirror) {
                const label = element('span');
                const act = selector => () => {
                    const row = Array.from(list.querySelectorAll(rowSelector)).find(item => orderId(item) === id);
                    row?.querySelector(selector)?.click();
                };
                const toggle = button('开关', act('.prompt-manager-toggle-action'));
                const edit = button('编辑', act('.prompt-manager-edit-action'));
                const line = element('div', { className: 'wpt-favorite-row' }, label, toggle, edit);
                mirror = { label, toggle, edit, line };
                state.favoriteRows.set(id, mirror);
                body.append(line);
            }
            setText(mirror.label, source.querySelector('[data-pm-name]')?.textContent.trim() || id);
            setHidden(mirror.toggle, !source.querySelector('.prompt-manager-toggle-action'));
            setHidden(mirror.edit, !source.querySelector('.prompt-manager-edit-action'));
        }
    }

    function dragContext() {
        const pm = getPM();
        const name = getManager()?.getSelectedPresetName();
        if (!pm?.activeCharacter || !isPresetReady(getManager(), name)) return null;
        return { pm, name, character: pm.activeCharacter.id, order: pm.getPromptOrderForCharacter(pm.activeCharacter) };
    }

    function dragRows(rows, row) {
        const group = row.dataset.wptGroup;
        if (!settings.promptTools) return rows.filter(item => orderId(item));
        // Group headers live above TT's separator. Their CSS order, not their
        // DOM position, determines which item the pointer is passing.
        return rows.filter(item => item.dataset.wptGroup === group && !item.classList.contains('wpt-empty-group'))
            .sort((a, b) => Number(a.style.order) - Number(b.style.order));
    }

    async function commitDrag(rows, row, next, previous, start) {
        const current = dragContext();
        if (!current || current.name !== start.name || current.character !== start.character || current.order !== start.order) {
            throw new Error('预设或角色已切换，未更改顺序。');
        }
        const { order, name, pm, character } = current;
        const data = read(name);
        const idsFor = item => item.dataset.wptGroupHeader
            ? order.map(entry => entry.identifier).filter(id => data.members.get(id) === item.dataset.wptGroupHeader)
            : [orderId(item)];
        const peers = row.dataset.wptGroup ? rows.map(orderId) : null;
        const updated = movePromptRows(order, idsFor(row), idsFor(next ?? previous), !next, peers);
        if (updated.every((item, index) => item === order[index])) return;
        const before = order.slice();
        const ids = updated.map(entry => entry.identifier);
        const paint = () => {
            if (pm.renderPromptManagerListItems) {
                void pm.renderPromptManagerListItems();
                pm.renderDebounced?.();
            } else pm.renderNowAndRefresh?.();
            ctx.saveSettingsDebounced();
        };
        order.splice(0, order.length, ...updated);
        paint();
        try {
            await saveChange(name, stored => withPromptOrder(stored, character, ids));
        } catch (error) {
            if (dragContext()?.order === order && order.length === updated.length && order.every((item, i) => item === updated[i])) {
                order.splice(0, order.length, ...before);
                paint();
            }
            throw error;
        }
    }

    return { render, refresh, saveEdited, commitDrag, dragRows, dragContext };
}
