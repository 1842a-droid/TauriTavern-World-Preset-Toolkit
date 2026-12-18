import { createBackupTools } from './backups.js?v=1.8.0';
import { copyLibraryToPreset, libraryPreview, listLibrary, removeLibraryRecord } from './prompt-library.js?v=1.8.0';
import { createPresetGroups } from './preset-groups.js?v=1.8.0';
import { beginPresetSwitch, finishPresetSwitch, incompleteMessage, isPresetReady, isPresetShell, promptSnapshot } from './preset-state.js?v=1.8.0';
import { getPresetListView } from './preset-list-host.js?v=1.8.0';
import { mountDrag } from './drag.js?v=1.8.0';
import { button, element, notify, setting, text } from './ui.js?v=1.8.0';

const listId = 'completion_prompt_manager_list';
const rowSelector = 'li[data-pm-identifier], li[data-wpt-group-header]';
const collapseAnchors = ['character_names_display', 'openai_enable_web_search', 'openai_function_calling',
    'openai_request_images', 'openai_reasoning_effort', 'openai_verbosity', 'openai_logit_bias_preset', 'openai_show_thoughts'];

export const presetDefaults = {
    promptTools: true,
    promptEditInMenu: false,
    promptDrag: true,
    promptWholeRow: true,
    promptScroll: true,
    promptSwitch: true,
    promptQuickToggle: true,
    collapseSettings: true,
    promptEditor: false,
    saveAfterEdit: false,
    autoBackup: true,
    backupCleanup: true,
    backupKeep: 200,
};

export function createPresetTools(ctx, settings) {
    const manager = () => ctx.getPresetManager?.('openai');
    const presetName = () => manager()?.getSelectedPresetName();
    let openai;
    const snapshot = name => promptSnapshot(manager(), name, openai?.getChatCompletionPreset);
    const backup = createBackupTools(manager, settings, snapshot);
    let loadEditor;
    let disposeEditor;
    let editorTarget;
    const attached = new WeakSet();
    const deletePatched = new WeakSet();
    const isCurrent = name => isPresetReady(manager(), name);
    const promptManager = () => openai?.promptManager;

    const groups = createPresetGroups(ctx, settings, promptManager, openLibrary);

    async function openLibrary() {
        const content = makeLibrary(true);
        if (ctx.callGenericPopup && ctx.POPUP_TYPE) {
            await ctx.callGenericPopup(content, ctx.POPUP_TYPE.TEXT, '', { okButton: '关闭', cancelButton: false, wide: true });
            return;
        }
        const view = element('dialog', { className: 'wpt-library-popup' }, content);
        view.append(button('关闭', () => view.close()));
        document.body.append(view);
        view.addEventListener('close', () => view.remove(), { once: true });
        view.showModal();
    }

    function collapse() {
        const host = document.getElementById('openai_settings');
        if (!host) return;
        const children = Array.from(host.children);
        let toggle = children.find(node => node.classList.contains('wpt-native-collapse'));
        if (!settings.collapseSettings) {
            toggle?.remove();
            for (const node of children) {
                if (node.classList.contains('wpt-collapse-block')) node.classList.remove('wpt-collapse-block', 'wpt-hidden');
            }
            return;
        }
        // Walk up from the known settings, avoiding a scan of the full prompt list on each redraw.
        const anchored = new Set(collapseAnchors.map(id => document.getElementById(id)?.parentElement?.closest('#openai_settings > *')));
        const blocks = children.filter(node => anchored.has(node) && !node.querySelector('#completion_prompt_manager'));
        if (!blocks.length) return;
        const apply = () => {
            for (const block of blocks) {
                block.classList.toggle('wpt-collapse-block', true);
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
        showRecovery();
        installAdjacentPresetSelection();
        collapse();
        const { list, foreign } = getPresetListView(promptManager(), ctx);
        if (list && !foreign && !attached.has(list)) {
            attached.add(list);
            mountDrag(list, rowSelector, () => ({
                mode: settings.promptDrag ? 'line' : 'off', wholeRow: settings.promptWholeRow,
            }), () => isCurrent(presetName()) && !list.classList.contains('wpt-group-filtered') && !list.classList.contains('wpt-duplicate-list') && !list.closest('.bai-bai-preset-vue-list-host'), {
                rows: groups.dragRows,
                context: groups.dragContext,
                commit: groups.commitDrag,
            });
        }
        if (list) {
            list.classList.toggle('wpt-line-drag', settings.promptDrag && !foreign);
            list.classList.toggle('wpt-prompt-scroll', settings.promptScroll && !foreign);
            groups.render(list, foreign);
        }
        syncEditor();
    }

    document.addEventListener('click', event => {
        const toggle = event.target.closest?.(`#${listId} .prompt-manager-toggle-action`);
        const pm = promptManager();
        if (!toggle || !settings.promptQuickToggle || !pm?.activeCharacter || !isCurrent(presetName()) || toggle.closest('.bai-bai-preset-vue-list-host')) return;
        const row = toggle.closest('[data-pm-identifier]');
        const entry = pm.getPromptOrderEntry(pm.activeCharacter, row?.dataset.pmIdentifier);
        if (!entry) return;
        event.stopImmediatePropagation();
        entry.enabled = !entry.enabled;
        row.classList.toggle('completion_prompt_manager_prompt_disabled', !entry.enabled);
        toggle.classList.toggle('fa-toggle-on', entry.enabled);
        toggle.classList.toggle('fa-toggle-off', !entry.enabled);
        const counts = pm.tokenHandler?.getCounts?.();
        if (counts) counts[entry.identifier] = null;
        groups.refresh();
        pm.renderDebounced?.();
        void Promise.resolve(pm.saveServiceSettings()).catch(error => notify(error.message, 'error'));
    }, true);

    function showRecovery() {
        const prompts = document.getElementById('completion_prompt_manager');
        const host = document.getElementById('openai_api-presets') ?? prompts;
        if (!host) return;
        const current = manager();
        const name = current?.getSelectedPresetName();
        const notice = document.getElementsByClassName('wpt-preset-recovery')[0];
        const missing = Boolean(name && isPresetShell(current.getCompletionPresetByName(name)));
        // At startup TT may restore the previous working list without a change event.
        // Keep unsaved settings intact, but never present that list as this preset.
        prompts?.classList.toggle('wpt-missing-preset', missing);
        if (!missing) {
            notice?.remove();
            return;
        }
        if (notice?.dataset.name === name) return;
        notice?.remove();
        const box = element('div', { className: 'wpt-preset-recovery wpt-stack', role: 'alert' }, text(incompleteMessage));
        box.dataset.name = name;
        const prefix = name.replace(/ \(\d+\)$/, '') + ' - 恢复 ';
        const options = Array.from(document.getElementById('settings_preset_openai')?.options ?? []);
        const copy = options.filter(option => {
            if (!option.text.startsWith(prefix)) return false;
            const data = current.getCompletionPresetByName(option.text);
            return data?.prompts?.length && Array.isArray(data.prompt_order);
        })
            .sort((a, b) => b.text.localeCompare(a.text))[0];
        if (copy) box.append(button('切换到「' + copy.text + '」', async () => {
            if (!copy.isConnected || name !== presetName()) throw new Error('预设列表已变化，请重新选择。');
            await current.selectPreset(copy.value);
        }));
        host.prepend(box);
    }

    const beforeSwitch = ctx.eventTypes?.OAI_PRESET_CHANGED_BEFORE;
    const afterSwitch = ctx.eventTypes?.OAI_PRESET_CHANGED_AFTER;
    if (beforeSwitch) ctx.eventSource.on(beforeSwitch, event => {
        beginPresetSwitch(afterSwitch ? manager() : null, event);
        const presetSelect = document.getElementById('settings_preset_openai');
        if (settings.promptSwitch && document.activeElement === presetSelect && matchMedia('(pointer: coarse)').matches) presetSelect.blur();
    });
    if (afterSwitch) ctx.eventSource.on(afterSwitch, () => {
        finishPresetSwitch(manager());
        showRecovery();
    });

    document.addEventListener('click', event => {
        if (!event.target.closest?.('#update_oai_preset, #completion_prompt_manager_popup_entry_form_save, #completion_prompt_manager_list .prompt-manager-toggle-action')) return;
        const name = presetName();
        if (!name || isCurrent(name)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        notify(isPresetShell(manager().getCompletionPresetByName(name)) ? incompleteMessage : '预设正在切换，请稍后重试。', 'warning');
    }, true);

    function installAdjacentPresetSelection() {
        const host = manager();
        if (typeof host?.deletePreset !== 'function' || deletePatched.has(host)) return;
        deletePatched.add(host);
        const original = host.deletePreset;
        host.deletePreset = async function (name) {
            const active = this.getSelectedPresetName();
            const api = document.getElementById('settings_preset_openai');
            const index = api?.selectedIndex ?? -1;
            const next = api?.options[index + 1] ?? Array.from(api?.options ?? []).find((option, i) => i !== index && !option.disabled);
            const deletion = original.call(this, name);
            const fallback = this.getSelectedPresetName();
            const result = await deletion;
            if (result && settings.promptSwitch && (!name || name === active) && next?.isConnected && this.getSelectedPresetName() === fallback) {
                this.selectPreset(next.value);
            }
            return result;
        };
    }

    const savedButton = '#completion_prompt_manager_popup_entry_form_save';
    document.addEventListener('click', event => {
        const clicked = event.target.closest?.(savedButton);
        if (!clicked || !settings.saveAfterEdit) return;
        const id = clicked.dataset.pmPrompt;
        const name = presetName();
        const popup = clicked.closest('#completion_prompt_manager_popup');
        const pm = promptManager();
        if (!id || !name || !pm || !popup?.classList.contains('openDrawer')) return;
        // Run after the native form handler, which only closes a valid form.
        clicked.addEventListener('click', async saved => {
            if (saved !== event || popup.classList.contains('openDrawer') || !isCurrent(name) || !pm.getPromptById(id)) return;
            try {
                await groups.saveEdited(name, snapshot(name));
            } catch (error) {
                notify('条目已编辑，但预设保存失败。' + error.message, 'error');
            }
        }, { once: true });
    }, true);

    async function syncEditor() {
        const target = document.getElementById('completion_prompt_manager_popup_entry_form_prompt');
        if (!settings.promptEditor || target !== editorTarget) {
            disposeEditor?.();
            disposeEditor = null;
            editorTarget = target;
        }
        if (!settings.promptEditor || !target || disposeEditor || loadEditor) return;
        loadEditor = import('./editor.bundle.js').then(module => {
            if (settings.promptEditor && editorTarget?.isConnected) disposeEditor = module.enhance(editorTarget);
        }).catch(error => {
            console.warn('[世界书与预设工具箱] CodeMirror 加载失败', error);
            settings.promptEditor = false;
            ctx.saveSettingsDebounced();
        }).finally(() => { loadEditor = null; });
    }

    function render(save) {
        const controls = element('div', { className: 'wpt-preset-options' });
        const options = [
            ['promptEditor', '预设内容 CodeMirror 编辑器'],
            ['promptScroll', '预设界面滚动优化'],
            ['collapseSettings', '预设界面折叠'],
            ['promptDrag', '预设条目拖拽优化'],
            ['promptWholeRow', '手机预设条目整条拖拽'],
            ['promptSwitch', '切换预设快速刷新'],
            ['promptQuickToggle', '快速切换条目开关'],
            ['promptTools', '预设分组'],
            ['promptEditInMenu', '分组后把编辑按钮收进菜单'],
            ['saveAfterEdit', '保存条目后自动保存预设'],
        ];
        for (const [key, label] of options) {
            controls.append(setting(settings, key, label, save));
        }
        return element('div', {},
            element('fieldset', { className: 'wpt-preset-fieldset' }, element('legend', { textContent: '预设优化' }), controls),
            text('拖动左侧手柄可调整条目或整组顺序。手机开启整条拖拽后，也可以长按标题拖动。'),
            text('点「⋯」展开操作，双击条目空白处可标记分组首尾或移动单条。'),
            makeLibrary(),
            backup.render(save));
    }

    function makeLibrary(open = false) {
        const view = element('details', { className: 'wpt-section wpt-preset-library', open }, element('summary', { textContent: '收藏条目（全局库）' }));
        const refresh = () => {
            if (view.open) void loadLibrary(view).catch(error => notify(error.message, 'error'));
        };
        view.addEventListener('toggle', refresh);
        refresh();
        return view;
    }

    document.addEventListener('wpt-library-changed', () => {
        groups.refresh();
        for (const view of document.querySelectorAll('.wpt-preset-library[open]')) {
            void loadLibrary(view).catch(error => notify(error.message, 'error'));
        }
    });

    async function loadLibrary(view) {
        const entries = await listLibrary(manager());
        if (!view.open) return;
        const summary = view.firstElementChild;
        view.replaceChildren(summary, element('div', { className: 'wpt-section-body wpt-stack' },
            ...(entries.length ? entries.map(record => element('div', { className: 'wpt-record' },
                libraryPreview(record),
                button('加入当前预设', async () => {
                    const name = presetName();
                    if (!name) throw new Error('请先打开目标预设');
                    await copyLibraryToPreset(ctx, manager(), name, [record]);
                    notify('已加入当前预设');
                }),
                button('移除', async () => {
                    await removeLibraryRecord(manager(), record);
                }))) : [text('点预设条目的「⋯」，再点星星即可收藏。')])));
    }

    void import('/scripts/openai.js').then(module => {
        openai = module;
        update();
    }).catch(error => console.warn('[世界书与预设工具箱] 无法连接聊天补全预设', error));
    return { render, update };
}
