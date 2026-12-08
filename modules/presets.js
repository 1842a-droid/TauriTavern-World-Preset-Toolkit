import { createBackupTools, storage } from './backups.js';
import { createPresetGroups } from './preset-groups.js';
import { getPresetListView } from './preset-list-host.js';
import { mountDrag } from './drag.js';
import { button, element, notify, setting, text } from './ui.js';

const listId = 'completion_prompt_manager_list';
const rowSelector = '.completion_prompt_manager_prompt_draggable[data-pm-identifier]';
const linked = ['promptDrag', 'promptWholeRow', 'promptScroll', 'promptQuickToggle'];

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
    const linkedEnabled = linked.some(key => settings[key] === true);
    for (const key of linked) settings[key] = linkedEnabled;
    const manager = () => ctx.getPresetManager?.('openai');
    const presetName = () => manager()?.getSelectedPresetName();
    const backup = createBackupTools(manager, settings);
    let openai;
    let loadEditor;
    let disposeEditor;
    const attached = new WeakSet();
    const deletePatched = new WeakSet();
    const isCurrent = name => Boolean(name) && name === presetName();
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
        installAdjacentPresetSelection();
        collapse();
        const { list, foreign } = getPresetListView(promptManager(), ctx);
        if (list && !foreign && !attached.has(list)) {
            attached.add(list);
            mountDrag(list, rowSelector, () => ({
                mode: settings.promptDrag ? 'line' : 'off', wholeRow: settings.promptWholeRow,
            }), () => !list.classList.contains('wpt-group-filtered') && !list.classList.contains('wpt-duplicate-list') && !list.closest('.bai-bai-preset-vue-list-host'), {
                acceptRow: groups.acceptRow,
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
        if (!toggle || !settings.promptQuickToggle || !pm?.activeCharacter || toggle.closest('.bai-bai-preset-vue-list-host')) return;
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

    const beforeSwitch = ctx.eventTypes?.OAI_PRESET_CHANGED_BEFORE;
    if (beforeSwitch) ctx.eventSource.on(beforeSwitch, () => {
        const presetSelect = document.getElementById('settings_preset_openai');
        if (settings.promptSwitch && document.activeElement === presetSelect && matchMedia('(pointer: coarse)').matches) presetSelect.blur();
    });
    const afterSwitch = ctx.eventTypes?.OAI_PRESET_CHANGED_AFTER;
    if (afterSwitch) ctx.eventSource.on(afterSwitch, update);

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
        if (!clicked || !(settings.saveAfterEdit || settings.promptQuickToggle)) return;
        const before = clicked.dataset.pmPrompt;
        const name = presetName();
        const popup = clicked.closest('#completion_prompt_manager_popup');
        const wasOpen = popup?.classList.contains('openDrawer');
        const pm = promptManager();
        const existing = pm?.getPromptById(before);
        if (!wasOpen || !existing) return;
        // Preserve native form handling and let the next token refresh reconcile the list.
        if (settings.promptQuickToggle && typeof pm.renderNowAndRefresh === 'function') {
            const render = pm.renderNowAndRefresh;
            const fast = () => {
                const row = Array.from(document.getElementById(listId)?.querySelectorAll('[data-pm-identifier]') ?? [])
                    .find(item => item.dataset.pmIdentifier === before);
                const title = row?.querySelector('[data-pm-name]');
                if (title) {
                    title.dataset.pmName = existing.name;
                    const label = [...title.childNodes].reverse().find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
                    if (label) label.textContent = ` ${existing.name}`;
                }
                pm.renderDebounced?.();
            };
            pm.renderNowAndRefresh = fast;
            queueMicrotask(() => { if (pm.renderNowAndRefresh === fast) pm.renderNowAndRefresh = render; });
        }
        setTimeout(() => {
            if (!settings.saveAfterEdit || popup.classList.contains('openDrawer') || !isCurrent(name) || !pm.getPromptById(before)) return;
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
        const controls = element('div', { className: 'wpt-preset-options' });
        const toggle = (key, label) => setting(settings, key, label, () => {
            if (linked.includes(key)) {
                for (const related of linked) settings[related] = settings[key];
                for (const field of controls.querySelectorAll('[data-wpt-linked]')) {
                    field.checked = settings[key];
                }
            }
            save();
        });
        const options = [
            ['promptEditor', '预设内容 CodeMirror 编辑器'],
            ['promptScroll', '预设界面滚动优化'],
            ['collapseSettings', '预设界面折叠'],
            ['promptDrag', '预设条目拖拽优化'],
            ['promptWholeRow', '手机预设条目整条拖拽'],
            ['promptSwitch', '切换预设快速刷新'],
            ['promptQuickToggle', '预设快速操作'],
            ['promptTools', '预设分组'],
            ['promptEditInMenu', '分组后把编辑按钮收进菜单'],
            ['saveAfterEdit', '保存条目后自动保存预设'],
        ];
        for (const [key, label] of options) {
            const control = toggle(key, label);
            if (linked.includes(key)) control.querySelector('input').dataset.wptLinked = '';
            controls.append(control);
        }
        return element('div', {},
            element('fieldset', { className: 'wpt-preset-fieldset' }, element('legend', { textContent: '预设优化' }), controls),
            text('到聊天补全的预设条目列表查看分组。点条目右侧的「⋯」展开操作。'),
            makeLibrary());
    }

    function makeLibrary(open = false) {
        const view = element('details', { className: 'wpt-section wpt-preset-library', open }, element('summary', { textContent: '全局库' }));
        const refresh = () => {
            if (view.open) void loadLibrary(view).catch(error => notify(error.message, 'error'));
        };
        view.addEventListener('toggle', refresh);
        refresh();
        return view;
    }

    document.addEventListener('wpt-library-changed', () => {
        for (const view of document.querySelectorAll('.wpt-preset-library[open]')) {
            void loadLibrary(view).catch(error => notify(error.message, 'error'));
        }
    });

    async function loadLibrary(view) {
        const entries = await storage('library', ['getAll']);
        if (!view.open) return;
        const summary = view.firstElementChild;
        view.replaceChildren(summary, element('div', { className: 'wpt-section-body wpt-stack' },
            ...(entries.length ? entries.map(({ id, prompt }) => element('div', { className: 'wpt-record' },
                element('strong', { textContent: prompt.name || '未命名条目' }),
                button('加入当前预设', async () => {
                    const pm = promptManager();
                    const active = pm?.activeCharacter;
                    const name = presetName();
                    if (!active || !name) throw new Error('请先打开目标预设');
                    const identifier = crypto.randomUUID();
                    pm.addPrompt({ ...structuredClone(prompt), identifier }, identifier);
                    pm.getPromptOrderForCharacter(active).push({ identifier, enabled: false });
                    pm.renderNowAndRefresh();
                    await pm.saveServiceSettings();
                    if (isCurrent(name)) await manager().savePreset(name);
                }),
                button('移除', async () => {
                    await storage('library', ['delete', id]);
                    await loadLibrary(view);
                }))) : [text('点预设条目的「⋯」，再点数据库图标即可入库。')])));
    }

    void import('/scripts/openai.js').then(module => {
        openai = module;
        update();
    }).catch(error => console.warn('[世界书与预设工具箱] 无法连接聊天补全预设', error));
    return { render, update, renderBackups: backup.render };
}
