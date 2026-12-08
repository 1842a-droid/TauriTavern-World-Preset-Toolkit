import { readGroupData, serializeFavorites, serializeGroups } from './group-data.js';
import { button, element, notify, select, setText } from './ui.js';

const rowSelector = ':scope > li[data-pm-identifier]';
const orderId = row => row.dataset.pmIdentifier;
const normalized = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase();

export function createPresetGroups(ctx, settings, getPM) {
    const metadataByName = new Map();
    const controls = new WeakMap();
    const headers = new WeakMap();
    const hooked = new WeakSet();
    const getManager = () => ctx.getPresetManager?.('openai');
    let lastPreset;
    let writeQueue = Promise.resolve();
    let query = '';
    let cached;

    function read(name = getManager()?.getSelectedPresetName()) {
        if (metadataByName.has(name)) return metadataByName.get(name);
        const manager = getManager();
        if (!name || !manager) return readGroupData(null);
        const live = manager.readPresetExtensionField?.({ name, path: '' });
        const stored = manager.getCompletionPresetByName?.(name)?.extensions;
        const baibai = { ...stored?.baibaiToolkit, ...live?.baibaiToolkit };
        const legacy = live?.worldPresetToolkit ?? stored?.worldPresetToolkit;
        const { presetPromptGroups: groups, presetPromptFavorites: favorites } = baibai;
        if (cached?.name === name && cached.groups === groups && cached.favorites === favorites && cached.legacy === legacy) return cached.data;
        const data = readGroupData({ baibaiToolkit: baibai, worldPresetToolkit: legacy });
        cached = { name, groups, favorites, legacy, data };
        return data;
    }

    function edit(change) {
        const manager = getManager();
        const name = manager?.getSelectedPresetName();
        if (!name) throw new Error('请先选择聊天补全预设。');
        const task = writeQueue.catch(() => {}).then(async () => {
            if (manager.getSelectedPresetName() !== name) throw new Error('预设已切换，请重试。');
            const data = structuredClone(read(name));
            if (change(data) === false) return;
            const stored = manager.getCompletionPresetByName?.(name);
            const liveSettings = manager.getPresetList().settings;
            if (!stored || !liveSettings) throw new Error('请先保存这个预设。');
            const merge = extensions => ({
                ...extensions,
                baibaiToolkit: {
                    ...extensions?.baibaiToolkit,
                    presetPromptGroups: serializeGroups(data),
                    presetPromptFavorites: serializeFavorites(data),
                },
            });
            const newPreset = { ...structuredClone(stored), extensions: merge(stored.extensions) };
            metadataByName.set(name, data);
            refresh();
            try {
                await manager.savePreset(name, newPreset, { skipUpdate: true });
                const { presets, preset_names: names } = manager.getPresetList();
                const index = Array.isArray(names) ? names.indexOf(name) : names[name];
                if (Number.isInteger(index) && index >= 0) presets[index] = newPreset;
                if (manager.getSelectedPresetName() === name) {
                    liveSettings.extensions = merge(liveSettings.extensions);
                    if (getPM()?.serviceSettings) getPM().serviceSettings.extensions = liveSettings.extensions;
                    ctx.saveSettingsDebounced();
                    getPM()?.renderDebounced?.();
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
        const original = pm.getPromptCollection;
        pm.getPromptCollection = function (...args) {
            if (!settings.promptTools || !this.activeCharacter) return original.apply(this, args);
            const data = read();
            const muted = new Set(data.groups.filter(group => !group.enabled).map(group => group.id));
            if (!muted.size) return original.apply(this, args);
            const entries = this.getPromptOrderForCharacter(this.activeCharacter)
                .filter(entry => entry.enabled && muted.has(data.members.get(entry.identifier)));
            for (const entry of entries) entry.enabled = false;
            try { return original.apply(this, args); }
            finally { for (const entry of entries) entry.enabled = true; }
        };
        if (!pm.isPromptDisabledForActiveCharacter) return;
        const isDisabled = pm.isPromptDisabledForActiveCharacter;
        pm.isPromptDisabledForActiveCharacter = function (id) {
            if (settings.promptTools) {
                const data = read();
                if (data.groups.some(group => !group.enabled && data.members.get(id) === group.id)) return true;
            }
            return isDisabled.call(this, id);
        };
    }

    function refresh() {
        const list = document.getElementById('completion_prompt_manager_list');
        if (list) render(list);
    }

    function render(list) {
        const host = list.closest('#completion_prompt_manager');
        if (!host) return;
        const manager = getManager();
        const presetName = manager?.getSelectedPresetName();
        const data = read(presetName);
        const pm = getPM();
        installGate(pm);
        const rows = Array.from(list.querySelectorAll(rowSelector));
        let state = headers.get(list);
        if (!state) {
            state = { rows: new Map(), favoriteRows: new Map(), favorites: null };
            headers.set(list, state);
        }
        if (!settings.promptTools || !presetName) {
            host.querySelector('.wpt-prompt-toolbar')?.remove();
            for (const group of state.rows.values()) group.element.remove();
            state.rows.clear();
            state.favorites?.remove();
            state.favorites = null;
            list.classList.remove('wpt-group-view');
            list.classList.remove('wpt-group-filtered');
            for (const row of rows) {
                const previous = controls.get(row);
                previous?.menu.remove();
                previous?.editAction?.classList.remove('wpt-group-menu-hidden');
                controls.delete(row);
                row.classList.remove('wpt-hidden', 'wpt-group-disabled');
                row.style.removeProperty('order');
                delete row.dataset.wptGroup;
            }
            return;
        }
        if (lastPreset !== presetName) {
            query = '';
            lastPreset = presetName;
        }
        let toolbar = host.querySelector('.wpt-prompt-toolbar');
        if (!toolbar) {
            const search = element('input', { className: 'text_pole', type: 'search', placeholder: '搜索预设条目' });
            search.setAttribute('aria-label', '搜索预设条目');
            search.addEventListener('input', () => { query = search.value; refresh(); });
            const add = button('新建分组', () => edit(meta => {
                const name = prompt('分组名称')?.trim();
                if (!name) return false;
                if (meta.groups.some(group => group.name === name)) throw new Error('分组名称已存在。');
                meta.groups.push({ id: crypto.randomUUID(), name, collapsed: false, enabled: true });
            }));
            toolbar = element('div', { className: 'wpt-controls wpt-prompt-toolbar' }, search, add);
            list.before(toolbar);
        }
        const search = toolbar.querySelector('input');
        if (search.value !== query) search.value = query;
        const term = normalized(query.trim());
        const byId = new Map(rows.map(row => [orderId(row), row]));
        const byGroup = new Map(data.groups.map((group, i) => [group.id, { group, index: i, count: 0, match: 0 }]));
        list.classList.add('wpt-group-view');
        list.classList.toggle('wpt-group-filtered', Boolean(term));
        for (const row of rows) {
            const id = orderId(row);
            const rowName = row.querySelector('[data-pm-name]')?.dataset.pmName || pm?.getPromptById(id)?.name;
            const matches = !term || normalized(`${rowName}\n${pm?.getPromptById(id)?.content ?? ''}`).includes(term);
            const info = byGroup.get(data.members.get(id));
            if (info) {
                info.count++;
                if (matches) info.match++;
                row.dataset.wptGroup = info.group.id;
            } else delete row.dataset.wptGroup;
            row.style.order = String(info ? info.index * 2 + 3 : data.groups.length * 2 + 4);
            row.classList.toggle('wpt-hidden', !matches || (!term && Boolean(info?.group.collapsed)));
            row.classList.toggle('wpt-group-disabled', info?.group.enabled === false);
            renderRowControls(row, id, data);
        }
        for (const [id, header] of state.rows) {
            if (!byGroup.has(id) || header.element.parentElement !== list) {
                header.element.remove();
                state.rows.delete(id);
            }
        }
        for (const { group, index, count, match } of byGroup.values()) {
            let header = state.rows.get(group.id);
            if (!header) {
                header = makeGroupHeader(group.id);
                list.append(header.element);
                state.rows.set(group.id, header);
            }
            header.element.style.order = String(index * 2 + 2);
            header.element.hidden = Boolean(term && !match);
            header.element.classList.toggle('wpt-group-disabled', !group.enabled);
            setText(header.open, `${group.collapsed && !term ? '▸' : '▾'} ${group.name} · ${count}`);
            header.open.setAttribute('aria-expanded', String(!group.collapsed || Boolean(term)));
            setText(header.toggle, group.enabled ? '整组开启' : '整组关闭');
            header.toggle.setAttribute('aria-pressed', String(group.enabled));
        }
        renderFavorites(list, state, data, byId, term);
    }

    function makeGroupHeader(id) {
        const mutate = action => () => edit(meta => {
            const group = meta.groups.find(item => item.id === id);
            if (!group) return false;
            return action(group, meta);
        });
        const open = button('', mutate(group => { group.collapsed = !group.collapsed; }));
        open.classList.add('wpt-group-title');
        const toggle = button('', mutate(group => { group.enabled = !group.enabled; }));
        const rename = button('重命名', mutate((group, data) => {
            const name = prompt('分组名称', group.name)?.trim();
            if (!name || name === group.name) return false;
            if (data.groups.some(item => item.name === name)) throw new Error('分组名称已存在。');
            group.name = name;
        }));
        const remove = button('解散分组', mutate((group, data) => {
            data.groups = data.groups.filter(item => item.id !== group.id);
            data.members = new Map([...data.members].filter(([, groupId]) => groupId !== group.id));
        }));
        const up = button('上移', mutate((group, data) => {
            const index = data.groups.indexOf(group);
            if (index < 1) return false;
            [data.groups[index - 1], data.groups[index]] = [group, data.groups[index - 1]];
        }));
        const menu = element('details', { className: 'wpt-group-menu' },
            element('summary', { title: '分组操作', textContent: '⋯' }),
            element('div', { className: 'wpt-group-actions' }, rename, up, remove));
        return { open, toggle, element: element('li', { className: 'wpt-group-header' }, open, toggle, menu) };
    }

    function renderRowControls(row, id, data) {
        const parent = row.querySelector('.prompt_manager_prompt_controls');
        if (!parent) return;
        const nativeEdit = parent.querySelector('.prompt-manager-edit-action');
        let state = controls.get(row);
        if (!state || state.menu.parentElement !== parent || state.editAction !== nativeEdit) {
            state?.menu.remove();
            const actions = makeRowActions(id, nativeEdit);
            const menu = element('details', { className: 'wpt-group-menu' },
                element('summary', { textContent: '⋯', title: '条目操作' }), actions.element);
            parent.prepend(menu);
            state = { ...actions, menu, editAction: nativeEdit };
            controls.set(row, state);
        }
        nativeEdit?.classList.toggle('wpt-group-menu-hidden', settings.promptEditInMenu);
        state.menu.hidden = Boolean(row.querySelector('.pt-entry-more-btn'));
        syncRowActions(state, id, data);
    }

    function makeRowActions(id, nativeEdit) {
        const move = select([], '');
        move.setAttribute('aria-label', '移动条目到分组');
        move.addEventListener('change', () => {
            const group = move.value;
            void edit(meta => {
                if (group) meta.members.set(id, group);
                else meta.members.delete(id);
            }).catch(error => notify(error.message, 'error'));
        });
        const star = button('收藏', () => edit(meta => {
            if (meta.favorites.includes(id)) meta.favorites = meta.favorites.filter(item => item !== id);
            else meta.favorites.push(id);
        }));
        const actions = element('div', { className: 'wpt-group-actions' }, move, star);
        const editProxy = nativeEdit ? button('编辑', () => nativeEdit.click()) : null;
        if (editProxy) actions.prepend(editProxy);
        return { element: actions, move, star, editProxy };
    }

    function syncRowActions(state, id, data) {
        if (state.editProxy) state.editProxy.hidden = !settings.promptEditInMenu;
        const values = [['', '未分组'], ...data.groups.map(group => [group.id, group.name])];
        if (values.length !== state.move.options.length || values.some(([id, text], i) => state.move.options[i]?.value !== id || state.move.options[i]?.text !== text)) {
            state.move.replaceChildren(...values.map(([value, textContent]) => element('option', { value, textContent })));
        }
        state.move.value = data.members.get(id) ?? '';
        setText(state.star, data.favorites.includes(id) ? '取消收藏' : '收藏');
    }

    document.addEventListener('wpt-transfer-entry-menu', event => {
        if (!settings.promptTools || !event.target.closest('#completion_prompt_manager_list')) return;
        const row = event.target.closest('[data-pm-identifier]');
        const menu = event.detail?.menu;
        if (!row || !menu) return;
        const id = orderId(row);
        const actions = makeRowActions(id, row.querySelector('.prompt-manager-edit-action'));
        actions.element.className = 'wpt-combined-entry-actions';
        syncRowActions(actions, id, read());
        menu.prepend(actions.element);
    });

    function renderFavorites(list, state, data, byId, term) {
        const matches = data.favorites.filter(id => byId.has(id) && (!term || !byId.get(id).classList.contains('wpt-hidden')));
        if (!matches.length) {
            state.favorites?.remove();
            return;
        }
        if (!state.favorites) {
            const toggle = button('', () => edit(meta => { meta.favoritesCollapsed = !meta.favoritesCollapsed; }));
            toggle.classList.add('wpt-group-title');
            state.favorites = element('li', { className: 'wpt-favorite-group' }, toggle, element('div', { className: 'wpt-favorite-rows' }));
        }
        if (state.favorites.parentElement !== list) list.append(state.favorites);
        const toggle = state.favorites.firstElementChild;
        setText(toggle, `${data.favoritesCollapsed ? '▸' : '▾'} ★ 收藏 · ${matches.length}`);
        toggle.setAttribute('aria-expanded', String(!data.favoritesCollapsed));
        const body = state.favorites.lastElementChild;
        if (data.favoritesCollapsed) {
            body.replaceChildren();
            state.favoriteRows.clear();
            return;
        }
        for (const [id, mirror] of state.favoriteRows) {
            if (!matches.includes(id)) {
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
            mirror.toggle.hidden = !source.querySelector('.prompt-manager-toggle-action');
            mirror.edit.hidden = !source.querySelector('.prompt-manager-edit-action');
        }
    }

    function commitDrag(rows, row, next, previous) {
        if (!settings.promptTools) return false;
        const pm = getPM();
        if (!pm?.activeCharacter) return false;
        const order = pm.getPromptOrderForCharacter(pm.activeCharacter);
        const before = rows.map(orderId);
        const updated = before.filter(id => id !== orderId(row));
        updated.splice(next ? updated.indexOf(orderId(next)) : updated.indexOf(orderId(previous)) + 1, 0, orderId(row));
        const ids = new Set(before);
        const positions = order.flatMap((entry, index) => ids.has(entry.identifier) ? [index] : []);
        const byId = new Map(order.map(entry => [entry.identifier, entry]));
        if (updated.length !== positions.length) return true;
        updated.forEach((id, index) => { order[positions[index]] = byId.get(id); });
        void pm.saveServiceSettings().catch(error => notify(error.message, 'error'));
        return true;
    }

    return { render, commitDrag, acceptRow: (candidate, origin) => !settings.promptTools || candidate.dataset.wptGroup === origin.dataset.wptGroup };
}
