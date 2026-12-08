import { readGroupData, serializeFavorites, serializeGroups } from './group-data.js';
import { storage } from './backups.js';
import { getPresetListView } from './preset-list-host.js';
import { button, element, notify, select, setText } from './ui.js';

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
    control.firstElementChild.className = `fa-solid fa-${name}`;
    control.setAttribute('aria-label', label);
    control.title = label;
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

    function edit(change, { entries = false, refreshPrompt = false, expectedName } = {}) {
        const manager = getManager();
        const name = expectedName ?? manager?.getSelectedPresetName();
        if (!name) throw new Error('请先选择聊天补全预设。');
        const task = writeQueue.catch(() => {}).then(async () => {
            if (manager.getSelectedPresetName() !== name) throw new Error('预设已切换，请重试。');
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
                if (manager.getSelectedPresetName() === name) {
                    liveSettings.extensions = merge(liveSettings.extensions);
                    const pm = getPM();
                    if (pm?.serviceSettings) pm.serviceSettings.extensions = liveSettings.extensions;
                    if (entries) {
                        for (const key of ['prompts', 'prompt_order']) {
                            liveSettings[key] = draft[key];
                            if (pm?.serviceSettings) pm.serviceSettings[key] = draft[key];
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
        const original = pm.getPromptCollection;
        pm.getPromptCollection = function (...args) {
            if (!settings.promptTools || foreign || !this.activeCharacter) return original.apply(this, args);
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
            if (settings.promptTools && !foreign) {
                const data = read();
                if (data.groups.some(group => !group.enabled && data.members.get(id) === group.id)) return true;
            }
            return isDisabled.call(this, id);
        };
    }

    function refresh() {
        const view = getPresetListView(getPM(), ctx);
        if (view.list) render(view.list, view.foreign);
    }

    function render(list, foreignLayout = false) {
        foreign = foreignLayout;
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
        if (!settings.promptTools || !presetName || foreign) {
            closeActions();
            host.querySelector('.wpt-prompt-toolbar')?.remove();
            for (const group of state.rows.values()) group.element.remove();
            state.rows.clear();
            state.favorites?.remove();
            state.favorites = null;
            const changed = list.classList.contains('wpt-group-view');
            list.classList.remove('wpt-group-view');
            list.classList.remove('wpt-group-filtered');
            for (const row of rows) {
                const previous = controls.get(row);
                previous?.controls.remove();
                previous?.editAction?.classList.remove('wpt-native-action-hidden');
                controls.delete(row);
                row.classList.remove('wpt-hidden', 'wpt-group-disabled');
                row.style.removeProperty('order');
                delete row.dataset.wptGroup;
                row.classList.remove('wpt-group-entry', 'wpt-actions-open');
            }
            if (foreign) host.querySelectorAll('.wpt-group-header, .wpt-favorite-group, .wpt-row-extra').forEach(node => node.remove());
            if (changed) document.dispatchEvent(new Event('wpt-preset-layout'));
            return;
        }
        if (lastPreset !== presetName) {
            closeActions();
            query = '';
            lastPreset = presetName;
        }
        let toolbar = host.querySelector('.wpt-prompt-toolbar');
        if (!toolbar) {
            const search = element('input', { className: 'text_pole', type: 'search', placeholder: '搜索预设条目' });
            search.setAttribute('aria-label', '搜索预设条目');
            search.addEventListener('input', () => { query = search.value; refresh(); });
            const add = iconButton('folder-plus', '新建分组', () => manageGroups());
            const library = iconButton('database', '打开全局库', openLibrary);
            toolbar = element('div', { className: 'wpt-controls wpt-prompt-toolbar' }, search, add, library);
            list.before(toolbar);
        }
        const search = toolbar.querySelector('input');
        if (search.value !== query) search.value = query;
        const term = normalized(query.trim());
        const byId = new Map(rows.map(row => [orderId(row), row]));
        const entries = new Map((pm?.activeCharacter ? pm.getPromptOrderForCharacter(pm.activeCharacter) : []).map(entry => [entry.identifier, entry]));
        const byGroup = new Map(data.groups.map((group, i) => [group.id, { group, index: i, count: 0, enabled: 0, match: 0 }]));
        if (!list.classList.contains('wpt-group-view')) {
            list.classList.add('wpt-group-view');
            document.dispatchEvent(new Event('wpt-preset-layout'));
        }
        list.classList.toggle('wpt-group-filtered', Boolean(term));
        for (const row of rows) {
            const id = orderId(row);
            const rowName = row.querySelector('[data-pm-name]')?.dataset.pmName || pm?.getPromptById(id)?.name;
            const matches = !term || normalized(`${rowName}\n${pm?.getPromptById(id)?.content ?? ''}`).includes(term);
            const info = byGroup.get(data.members.get(id));
            if (info) {
                info.count++;
                if (entries.get(id)?.enabled ?? !row.classList.contains('completion_prompt_manager_prompt_disabled')) info.enabled++;
                if (matches) info.match++;
                row.dataset.wptGroup = info.group.id;
            } else delete row.dataset.wptGroup;
            row.style.order = String(info ? info.index * 2 + 3 : data.groups.length * 2 + 4);
            row.classList.toggle('wpt-hidden', !matches || (!term && Boolean(info?.group.collapsed)));
            row.classList.toggle('wpt-group-disabled', info?.group.enabled === false);
            row.classList.toggle('wpt-group-entry', Boolean(info));
            renderRowControls(row, id, data);
        }
        for (const [id, header] of state.rows) {
            if (!byGroup.has(id) || header.element.parentElement !== list) {
                header.element.remove();
                state.rows.delete(id);
            }
        }
        for (const { group, index, count, enabled, match } of byGroup.values()) {
            let header = state.rows.get(group.id);
            if (!header) {
                header = makeGroupHeader(group.id);
                list.append(header.element);
                state.rows.set(group.id, header);
            }
            header.element.style.order = String(index * 2 + 2);
            header.element.hidden = Boolean(term && !match);
            header.element.classList.toggle('wpt-group-disabled', !group.enabled);
            setText(header.label, group.name);
            setText(header.count, `(${enabled}/${count})`);
            header.chevron.classList.toggle('wpt-open', !group.collapsed || Boolean(term));
            header.open.setAttribute('aria-expanded', String(!group.collapsed || Boolean(term)));
            setIconLabel(header.toggle, group.enabled ? 'toggle-on' : 'toggle-off', group.enabled ? '关闭整组' : '开启整组');
            header.toggle.setAttribute('aria-pressed', String(group.enabled));
        }
        renderFavorites(list, state, data, byId, term);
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
        const open = button('', mutate(group => { group.collapsed = !group.collapsed; }));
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
        const groupRow = element('li', { className: 'wpt-group-header' }, open,
            element('div', { className: 'wpt-group-buttons' }, toggle, rename, remove));
        groupRow.dataset.wptGroupHeader = id;
        return { open, toggle, chevron, count, label, element: groupRow };
    }

    function renderRowControls(row, id, data) {
        const parent = row.querySelector('.prompt_manager_prompt_controls');
        if (!parent) return;
        const nativeEdit = parent.querySelector('.prompt-manager-edit-action');
        let state = controls.get(row);
        if (!state || state.controls.parentElement !== parent || state.editAction !== nativeEdit) {
            state?.controls.remove();
            const favorite = iconButton('star', '取消收藏', () => toggleFavorite(id));
            favorite.classList.add('wpt-row-favorite', 'wpt-starred');
            const more = iconButton('ellipsis', '更多操作', () => {
                if (openActions === state) return closeActions();
                closeActions();
                openActions = state;
                setActionsOpen(state, true);
                state.actions.querySelector('button:not([hidden])')?.focus({ preventScroll: true });
            });
            const wrap = action => async () => {
                closeActions();
                await action();
            };
            const star = iconButton('star', '收藏', wrap(() => toggleFavorite(id)));
            const add = iconButton('database', '添加到全局库', wrap(() => addToLibrary(id)));
            const trash = iconButton('trash-can', '删除或移除', wrap(() => removeEntry(id)));
            trash.classList.add('wpt-destructive-icon');
            const copy = iconButton('copy', '复制条目', wrap(() => copyEntry(id)));
            const move = iconButton('folder-open', '移动到分组', wrap(() => manageGroups(id)));
            const editProxy = nativeEdit ? iconButton('pencil', '编辑条目', wrap(() => nativeEdit.click())) : null;
            const actions = element('span', { className: 'wpt-row-actions', hidden: true }, star, add, trash, copy, move, ...(editProxy ? [editProxy] : []));
            const extras = element('span', { className: 'wpt-row-extra' }, favorite, more, actions);
            more.setAttribute('aria-expanded', 'false');
            parent.prepend(extras);
            state = { controls: extras, more, actions, favorite, star, editProxy, editAction: nativeEdit };
            controls.set(row, state);
        }
        nativeEdit?.classList.toggle('wpt-native-action-hidden', settings.promptEditInMenu);
        const favorite = data.favorites.includes(id);
        state.favorite.hidden = !favorite || openActions === state;
        state.star.classList.toggle('wpt-starred', favorite);
        setIconLabel(state.star, 'star', favorite ? '取消收藏' : '收藏');
        if (state.editProxy) state.editProxy.hidden = !settings.promptEditInMenu;
    }

    function setActionsOpen(state, show) {
        state.actions.hidden = !show;
        state.more.hidden = show;
        state.more.setAttribute('aria-expanded', String(show));
        state.controls.closest('li')?.classList.toggle('wpt-actions-open', show);
        if (show) state.favorite.hidden = true;
        else state.favorite.hidden = !state.star.classList.contains('wpt-starred');
    }

    function closeActions(restoreFocus = false) {
        if (!openActions) return;
        const old = openActions;
        openActions = null;
        setActionsOpen(old, false);
        if (restoreFocus && old.more.isConnected) old.more.focus({ preventScroll: true });
    }

    document.addEventListener('click', event => {
        if (openActions && !openActions.controls.contains(event.target)) closeActions();
    }, true);
    document.addEventListener('keydown', event => {
        if (openActions && event.key === 'Escape') {
            event.stopPropagation();
            closeActions(true);
        }
    }, true);

    function toggleFavorite(id) {
        return edit(meta => {
            if (meta.favorites.includes(id)) meta.favorites = meta.favorites.filter(item => item !== id);
            else meta.favorites.push(id);
        });
    }

    async function addToLibrary(id) {
        const item = getPM()?.getPromptById(id);
        if (!item) throw new Error('找不到该条目。');
        await storage('library', ['put', { id: crypto.randomUUID(), prompt: structuredClone(item) }]);
        document.dispatchEvent(new Event('wpt-library-changed'));
        notify('已添加到全局库');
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
        const canPermanentlyDelete = pm.isPromptDeletionAllowed?.(current) ?? (!current.system_prompt && !current.marker);
        const message = element('div', {},
            element('strong', { textContent: current.name || '预设条目' }),
            element('p', { textContent: '仅移除会将条目从当前列表取下，以后仍可添加。彻底删除会同时删去预设里的条目定义。' }));
        let choice;
        if (ctx.callGenericPopup && ctx.POPUP_TYPE) {
            const customButtons = [{ text: '仅移除', result: 21 }];
            if (canPermanentlyDelete) customButtons.push({ text: '彻底删除', result: 22, classes: ['caution'] });
            choice = await ctx.callGenericPopup(message, ctx.POPUP_TYPE.TEXT, '', { okButton: false, cancelButton: '取消', customButtons });
        } else if (confirm(`从当前预设的列表移除「${current.name}」？`)) choice = 21;
        if (choice !== 21 && choice !== 22) return;
        const all = choice === 22 && canPermanentlyDelete;
        const activeId = pm.activeCharacter?.id;
        await edit((meta, draft) => {
            const active = draft.prompt_order.find(bucket => String(bucket.character_id) === String(activeId))
                ?? draft.prompt_order.find(bucket => bucket.order?.some(entry => entry.identifier === id));
            if (!active && !all) return false;
            for (const bucket of all ? draft.prompt_order : [active]) {
                if (Array.isArray(bucket.order)) bucket.order = bucket.order.filter(entry => entry.identifier !== id);
            }
            if (all) draft.prompts = draft.prompts.filter(value => value.identifier !== id);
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

    return { render, refresh, commitDrag, acceptRow: (candidate, origin) => !settings.promptTools || candidate.dataset.wptGroup === origin.dataset.wptGroup };
}
