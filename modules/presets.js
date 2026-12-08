import { createBackupTools, storage } from './backups.js';
import { mountDrag } from './drag.js';
import { button, element, notify, section, select, setting, setText, text } from './ui.js';

const listId = 'completion_prompt_manager_list';
const rowSelector = '.completion_prompt_manager_prompt_draggable[data-pm-identifier]';
const metaPath = 'worldPresetToolkit.promptMetadata';
const ungrouped = '_ungrouped';
const anyGroup = '_all';
const allFavorites = '_favorites';
const searchValue = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase();

export const presetDefaults = {
    promptTools: true,
    promptDrag: true,
    promptWholeRow: false,
    promptScroll: true,
    promptSwitch: true,
    promptQuickToggle: true,
    collapseSettings: false,
    promptEditor: false,
    saveAfterEdit: false,
    autoBackup: true,
    backupCleanup: true,
    backupKeep: 200,
};

export function createPresetTools(ctx, settings) {
    const manager = () => ctx.getPresetManager?.('openai');
    const presetName = () => manager()?.getSelectedPresetName();
    const backup = createBackupTools(manager, settings);
    let openai;
    let loadEditor;
    let disposeEditor;
    let filter = '';
    let groupFilter = anyGroup;
    let currentName;
    let groupSave = Promise.resolve();
    const pendingMeta = new Map();
    const attached = new WeakSet();
    const isCurrent = name => Boolean(name) && name === presetName();
    const promptManager = () => openai?.promptManager;

    function getMetadata(name = presetName()) {
        if (pendingMeta.has(name)) return pendingMeta.get(name);
        const host = manager();
        if (!name || !host?.readPresetExtensionField) return { groups: [], members: {}, favorites: [] };
        const read = path => host.readPresetExtensionField({ name, path });
        const ours = read(metaPath);
        const original = ours ? null : read('baibaiToolkit.presetPromptGroups');
        const groups = Array.isArray(ours?.groups ?? original?.groups) ? (ours?.groups ?? original.groups)
            .filter(group => typeof group?.id === 'string' && group.id && ![anyGroup, allFavorites, ungrouped].includes(group.id))
            .map(group => ({ id: group.id, name: String(group.name || '未命名分组') })) : [];
        const originalFavorites = ours ? null : read('baibaiToolkit.presetPromptFavorites');
        return {
            groups,
            members: Object.fromEntries(Object.entries(ours?.members ?? original?.prompts ?? {}).map(([id, value]) => [id, value?.groupId ?? value])),
            favorites: Array.isArray(ours?.favorites ?? originalFavorites) ? (ours?.favorites ?? originalFavorites).filter(id => typeof id === 'string') : [],
        };
    }

    function editMetadata(name, edit) {
        const host = manager();
        if (!isCurrent(name) || !host?.writePresetExtensionField) throw new Error('预设已切换，请重新打开条目管理');
        const metadata = getMetadata(name);
        edit(metadata);
        pendingMeta.set(name, metadata);
        const task = groupSave.catch(() => {}).then(() => host.writePresetExtensionField({ name, path: metaPath, value: metadata }));
        groupSave = task;
        return task.finally(() => {
            if (pendingMeta.get(name) === metadata) pendingMeta.delete(name);
            refreshList();
        });
    }

    function livePrompts() {
        const pm = promptManager();
        const active = pm?.activeCharacter;
        if (!active) return [];
        return pm.getPromptOrderForCharacter(active).flatMap(entry => {
            const prompt = pm.getPromptById(entry.identifier);
            return prompt ? [{ prompt, entry }] : [];
        });
    }

    function filtersContain(id, rowName, content, metadata, search, group) {
        const assigned = Object.hasOwn(metadata.members, id) ? metadata.members[id] : null;
        const matchesGroup = group === anyGroup || (group === ungrouped && !assigned)
            || (group === allFavorites && metadata.favorites.includes(id)) || group === assigned;
        return matchesGroup && (!search || searchValue(`${rowName}\n${content}`).includes(search));
    }

    function groupOptions(metadata) {
        return [[anyGroup, '全部分组'], [allFavorites, '★ 收藏'], [ungrouped, '未分组'], ...metadata.groups.map(group => [group.id, group.name])];
    }

    function syncSelect(control, values, desired) {
        const options = Array.from(control.options);
        if (options.length !== values.length || values.some(([id, label], index) => options[index]?.value !== id || options[index]?.text !== label)) {
            control.replaceChildren(...values.map(([value, textContent]) => element('option', { value, textContent })));
        }
        control.value = desired;
    }

    function refreshList() {
        const list = document.getElementById(listId);
        if (!list) return;
        list.classList.toggle('wpt-prompt-scroll', settings.promptScroll);
        const host = list.closest('#completion_prompt_manager');
        if (!host) return;
        let toolbar = host.querySelector('.wpt-prompt-toolbar');
        if (settings.promptTools && !toolbar) {
            const query = element('input', { type: 'search', className: 'text_pole', placeholder: '搜索预设条目', value: filter });
            query.setAttribute('aria-label', query.placeholder);
            const selectGroup = select([], groupFilter);
            selectGroup.setAttribute('aria-label', '筛选预设分组');
            query.addEventListener('input', () => { filter = query.value; refreshList(); });
            selectGroup.addEventListener('change', () => { groupFilter = selectGroup.value; refreshList(); });
            toolbar = element('div', { className: 'wpt-controls wpt-prompt-toolbar' }, query, selectGroup);
            host.prepend(toolbar);
        }
        if (!settings.promptTools) {
            toolbar?.remove();
            for (const row of list.querySelectorAll('.wpt-hidden, .wpt-prompt-star')) {
                if (row.matches('.wpt-prompt-star')) row.remove();
                else row.classList.remove('wpt-hidden');
            }
            return;
        }
        const metadata = getMetadata();
        const groups = groupOptions(metadata);
        if (!groups.some(([id]) => id === groupFilter)) groupFilter = anyGroup;
        syncSelect(toolbar.querySelector('select'), groups, groupFilter);
        const search = searchValue(filter.trim());
        const searchContent = search ? new Map(livePrompts().map(({ prompt }) => [prompt.identifier, prompt.content])) : null;
        for (const row of list.querySelectorAll(':scope > [data-pm-identifier]')) {
            const id = row.dataset.pmIdentifier;
            const name = row.querySelector('[data-pm-name]');
            if (!name) continue;
            row.classList.toggle('wpt-hidden', !filtersContain(id, name.textContent, searchContent?.get(id), metadata, search, groupFilter));
            let star = row.querySelector('.wpt-prompt-star');
            if (!star) {
                star = button('☆', async () => {
                    await editMetadata(presetName(), data => {
                        data.favorites = data.favorites.includes(id) ? data.favorites.filter(item => item !== id) : [...data.favorites, id];
                    });
                }, '切换条目收藏');
                star.classList.add('wpt-prompt-star');
                row.querySelector('.prompt_manager_prompt_controls')?.prepend(star);
            }
            const saved = metadata.favorites.includes(id);
            setText(star, saved ? '★' : '☆');
            star.setAttribute('aria-pressed', String(saved));
        }
    }

    function collapse() {
        const host = document.getElementById('openai_settings');
        if (!host) return;
        let toggle = host.querySelector(':scope > .wpt-native-collapse');
        if (!settings.collapseSettings) {
            toggle?.remove();
            for (const node of host.querySelectorAll(':scope > .wpt-collapse-block')) node.classList.remove('wpt-collapse-block', 'wpt-hidden');
            return;
        }
        const anchors = ['#character_names_display', '#openai_enable_web_search', '#openai_function_calling', '#openai_request_images', '#openai_reasoning_effort', '#openai_verbosity', '#openai_logit_bias_preset', '#openai_show_thoughts'];
        const blocks = Array.from(host.children).filter(node => !node.querySelector('#completion_prompt_manager') && node.querySelector(anchors.join(',')));
        if (!blocks.length) return;
        const apply = () => {
            for (const block of blocks) {
                block.classList.add('wpt-collapse-block');
                block.classList.toggle('wpt-hidden', !toggle.open);
            }
        };
        if (!toggle) {
            toggle = element('details', { className: 'wpt-native-collapse wpt-section' }, element('summary', { textContent: '预设高级设置' }));
            blocks[0].before(toggle);
        }
        toggle.ontoggle = apply;
        apply();
    }

    function update() {
        backup.update();
        collapse();
        const name = presetName();
        if (currentName !== name) {
            groupFilter = anyGroup;
            filter = '';
            const query = document.querySelector('.wpt-prompt-toolbar input');
            if (query) query.value = '';
            currentName = name;
        }
        const list = document.getElementById(listId);
        if (list && !attached.has(list)) {
            attached.add(list);
            mountDrag(list, rowSelector, () => ({
                mode: settings.promptDrag ? 'line' : 'off', wholeRow: settings.promptWholeRow,
            }), () => !settings.promptTools || (!filter.trim() && groupFilter === anyGroup));
        }
        list?.classList.toggle('wpt-line-drag', settings.promptDrag);
        refreshList();
        syncEditor();
    }

    function toggleEntries(identifiers, enabled) {
        const pm = promptManager();
        if (!pm?.activeCharacter) throw new Error('请先打开聊天补全的预设面板');
        const list = document.getElementById(listId);
        const ids = new Set(identifiers);
        const rows = list?.querySelectorAll('[data-pm-identifier]') ?? [];
        const allowed = new Set(Array.from(rows).filter(row => row.querySelector('.prompt-manager-toggle-action')).map(row => row.dataset.pmIdentifier));
        for (const entry of pm.getPromptOrderForCharacter(pm.activeCharacter)) {
            if (!ids.has(entry.identifier) || !allowed.has(entry.identifier)) continue;
            entry.enabled = enabled ?? !entry.enabled;
            const counts = pm.tokenHandler?.getCounts?.();
            if (counts) counts[entry.identifier] = null;
        }
        for (const row of rows) {
            const id = row.dataset.pmIdentifier;
            if (!ids.has(id) || !allowed.has(id)) continue;
            const state = pm.getPromptOrderEntry(pm.activeCharacter, id)?.enabled;
            const toggle = row.querySelector('.prompt-manager-toggle-action');
            row.classList.toggle('completion_prompt_manager_prompt_disabled', !state);
            toggle.classList.toggle('fa-toggle-on', state);
            toggle.classList.toggle('fa-toggle-off', !state);
        }
        pm.renderDebounced?.();
        return pm.saveServiceSettings();
    }

    document.addEventListener('click', event => {
        const toggle = event.target.closest?.(`#${listId} .prompt-manager-toggle-action`);
        if (!toggle || !settings.promptQuickToggle || !promptManager()?.activeCharacter) return;
        const id = toggle.closest('[data-pm-identifier]')?.dataset.pmIdentifier;
        if (!id) return;
        event.stopImmediatePropagation();
        void toggleEntries([id])?.catch(error => notify(error.message, 'error'));
    }, true);

    const afterSwitch = ctx.eventTypes?.OAI_PRESET_CHANGED_AFTER;
    if (afterSwitch) ctx.eventSource.on(afterSwitch, () => {
        if (settings.promptSwitch) {
            const presetSelect = document.getElementById('settings_preset_openai');
            if (document.activeElement === presetSelect && matchMedia('(pointer: coarse)').matches) presetSelect.blur();
        }
        update();
    });

    const savedButton = '#completion_prompt_manager_popup_entry_form_save';
    document.addEventListener('click', event => {
        const clicked = event.target.closest?.(savedButton);
        if (!clicked || !settings.saveAfterEdit) return;
        const before = clicked.dataset.pmPrompt;
        const name = presetName();
        const popup = clicked.closest('#completion_prompt_manager_popup');
        const wasOpen = popup?.classList.contains('openDrawer');
        setTimeout(() => {
            if (!wasOpen || popup.classList.contains('openDrawer') || !isCurrent(name) || !promptManager()?.getPromptById(before)) return;
            manager()?.savePreset(name).catch(error => notify(error.message, 'error'));
        }, 0);
    }, true);

    async function syncEditor() {
        const target = document.getElementById('completion_prompt_manager_popup_entry_form_prompt');
        if (!settings.promptEditor || !target) {
            disposeEditor?.();
            disposeEditor = null;
            return;
        }
        if (disposeEditor || loadEditor) return;
        loadEditor = import('./editor.bundle.js').then(module => {
            if (settings.promptEditor && target.isConnected) disposeEditor = module.enhance(target);
        }).catch(error => {
            console.warn('[世界书与预设工具箱] CodeMirror 加载失败', error);
            settings.promptEditor = false;
            ctx.saveSettingsDebounced();
        }).finally(() => { loadEditor = null; });
    }

    function render(save) {
        return element('div', {},
            section('预设条目管理', renderManager()),
            section('预设界面与性能',
                setting(settings, 'promptTools', '在原预设列表显示搜索、分组筛选和星标', save),
                setting(settings, 'collapseSettings', '收起预设高级设置', save),
                setting(settings, 'promptDrag', '条目拖拽使用插入线', save),
                setting(settings, 'promptWholeRow', '手机长按条目也可拖拽', save),
                setting(settings, 'promptScroll', '减少长列表离屏渲染', save),
                setting(settings, 'promptSwitch', '切换预设后收起移动端下拉选择', save),
                setting(settings, 'promptQuickToggle', '切换条目开关时优先刷新当前行', save),
                setting(settings, 'promptEditor', '条目正文使用 CodeMirror 编辑器', save),
                setting(settings, 'saveAfterEdit', '编辑已有条目后自动保存预设', save)));
    }

    function renderManager() {
        const name = presetName();
        const list = element('div', { className: 'wpt-stack' });
        const query = element('input', { type: 'search', className: 'text_pole', placeholder: '搜索条目标题或正文' });
        query.setAttribute('aria-label', query.placeholder);
        const group = select([], anyGroup);
        group.setAttribute('aria-label', '预设条目分组');
        const label = element('input', { type: 'text', className: 'text_pole', placeholder: '分组名称', maxLength: 80 });
        label.setAttribute('aria-label', label.placeholder);
        const library = element('details', { className: 'wpt-section' }, element('summary', { textContent: '跨预设条目库' }));
        library.addEventListener('toggle', () => {
            if (library.open) void renderLibrary(library, name, draw).catch(error => notify(error.message, 'error'));
        });
        const groupAction = (action, requiresGroup = false) => async () => {
            const value = label.value.trim();
            const selected = group.value;
            const exists = getMetadata(name).groups.find(row => row.id === selected);
            if (requiresGroup && !exists) throw new Error('请先选中一个分组');
            await editMetadata(name, data => action(data, exists, value));
            label.value = '';
            draw();
        };
        const makeGroup = groupAction((data, _exists, value) => {
            if (!value) throw new Error('请输入分组名称');
            if (data.groups.some(row => row.name === value)) throw new Error('分组名称已存在');
            data.groups.push({ id: crypto.randomUUID(), name: value });
        });
        const rename = groupAction((_data, row, value) => {
            if (!value) throw new Error('请输入新的分组名称');
            row = _data.groups.find(item => item.id === row.id);
            if (_data.groups.some(item => item !== row && item.name === value)) throw new Error('分组名称已存在');
            row.name = value;
        }, true);
        const remove = groupAction((data, row) => {
            data.groups = data.groups.filter(item => item.id !== row.id);
            data.members = Object.fromEntries(Object.entries(data.members).filter(([, id]) => id !== row.id));
        }, true);
        const bulkToggle = enabled => async () => {
            if (!isCurrent(name)) throw new Error('预设已切换，请重新打开条目管理');
            if (!getMetadata(name).groups.some(entry => entry.id === group.value)) throw new Error('请先选中一个分组');
            const metadata = getMetadata(name);
            const ids = livePrompts().map(({ prompt }) => prompt.identifier).filter(id => Object.hasOwn(metadata.members, id) && metadata.members[id] === group.value);
            await toggleEntries(ids, enabled);
            draw();
        };

        function draw() {
            const metadata = getMetadata(name);
            const options = groupOptions(metadata);
            const desired = options.some(([id]) => id === group.value) ? group.value : anyGroup;
            syncSelect(group, options, desired);
            const search = searchValue(query.value.trim());
            const entries = isCurrent(name) ? livePrompts().filter(({ prompt }) => filtersContain(prompt.identifier, prompt.name, prompt.content, metadata, search, desired)) : [];
            list.replaceChildren(...entries.map(({ prompt, entry }) => promptRow(prompt, entry, metadata)));
            if (!entries.length) list.append(text(name ? '没有匹配的已附加条目。请先在酒馆启用聊天补全并打开预设界面。' : '请先在酒馆选择聊天补全预设。'));
        }

        function promptRow(prompt, entry, metadata) {
            const id = prompt.identifier;
            const picker = select([['', '未分组'], ...metadata.groups.map(row => [row.id, row.name])],
                Object.hasOwn(metadata.members, id) ? metadata.members[id] : '');
            picker.setAttribute('aria-label', `${prompt.name}的分组`);
            picker.addEventListener('change', async () => {
                const value = picker.value;
                try {
                    await editMetadata(name, data => {
                        if (value) data.members = { ...data.members, [id]: value };
                        else delete data.members[id];
                    });
                } catch (error) { notify(error.message, 'error'); }
                draw();
            });
            const star = button(metadata.favorites.includes(id) ? '★' : '☆', async () => {
                await editMetadata(name, data => {
                    data.favorites = data.favorites.includes(id) ? data.favorites.filter(item => item !== id) : [...data.favorites, id];
                });
                draw();
            }, '收藏条目');
            const native = Array.from(document.querySelectorAll(`#${listId} [data-pm-identifier]`)).find(row => row.dataset.pmIdentifier === id);
            const toggle = native?.querySelector('.prompt-manager-toggle-action') ? [button(entry.enabled ? '关闭' : '开启', async () => {
                if (!isCurrent(name)) throw new Error('预设已切换，请重新打开条目管理');
                await toggleEntries([id]);
                draw();
            })] : [];
            const edit = native?.querySelector('.prompt-manager-edit-action') ? [button('编辑', control => {
                control.closest('dialog').close();
                native.querySelector('.prompt-manager-edit-action')?.click();
            })] : [];
            const add = prompt.marker ? [] : [button('入库', async () => {
                const item = { id: crypto.randomUUID(), prompt: JSON.parse(JSON.stringify(prompt)) };
                await storage('library', ['put', item]);
                notify('已存入跨预设条目库');
                if (library.open) await renderLibrary(library, name, draw);
            })];
            const label = element('strong', { textContent: prompt.name || id, title: prompt.name || id });
            return element('div', { className: 'wpt-record' }, label, picker, star, ...toggle, ...edit, ...add);
        }

        query.addEventListener('input', draw);
        group.addEventListener('change', draw);
        draw();
        return element('div', {},
            text(name ? `当前预设 · ${name}` : '当前无聊天补全预设'),
            element('div', { className: 'wpt-controls' }, query, group),
            element('div', { className: 'wpt-controls' }, label, button('新建', makeGroup), button('重命名', rename), button('移除分组', remove)),
            element('div', { className: 'wpt-controls' }, button('整组开启', bulkToggle(true)), button('整组关闭', bulkToggle(false))),
            library, list);
    }

    async function renderLibrary(view, name, draw) {
        const entries = await storage('library', ['getAll']);
        const summary = view.firstElementChild;
        view.replaceChildren(summary, element('div', { className: 'wpt-section-body wpt-stack' },
            ...(entries.length ? entries.map(({ id, prompt }) => element('div', { className: 'wpt-record' },
                element('strong', { textContent: prompt.name || '未命名条目' }),
                button('加入当前预设', async () => {
                    const pm = promptManager();
                    const active = pm?.activeCharacter;
                    if (!active || !isCurrent(name)) throw new Error('请先打开目标预设');
                    const identifier = crypto.randomUUID();
                    pm.addPrompt({ ...structuredClone(prompt), identifier }, identifier);
                    pm.getPromptOrderForCharacter(active).push({ identifier, enabled: false });
                    pm.renderNowAndRefresh();
                    await pm.saveServiceSettings();
                    await manager().savePreset(name);
                    draw();
                }),
                button('移除', async () => {
                    await storage('library', ['delete', id]);
                    await renderLibrary(view, name, draw);
                }))) : [text('从任一预设的条目选择「入库」，就能在这里复用。')])));
    }

    void import('/scripts/openai.js').then(module => {
        openai = module;
        update();
    }).catch(error => console.warn('[世界书与预设工具箱] 无法连接聊天补全预设', error));
    return { render, update, renderBackups: backup.render };
}
