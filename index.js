import { applyWorldLayoutDefaults, createWorldTools, worldDefaults } from './modules/world.js?v=1.7.1';
import { createPresetTools, presetDefaults } from './modules/presets.js?v=1.7.1';
import { button, element } from './modules/ui.js?v=1.7.1';
import { mountFloorMenu, openFloorManager } from './modules/floors.js?v=1.7.1';

const key = 'worldPresetToolkit';
const title = '世界书与预设工具箱';
const drawerId = 'wpt-settings-drawer';
let transferModule;

function getTransfer() {
    if (!transferModule) {
        const link = element('link', { rel: 'stylesheet', href: new URL('./modules/transfer.bundle.css?v=1.7.1', import.meta.url).href });
        document.head.append(link);
        transferModule = import('./modules/transfer.bundle.js?v=1.7.1').catch(error => {
            link.remove();
            transferModule = null;
            throw error;
        });
    }
    return transferModule;
}

function start() {
    const ctx = globalThis.SillyTavern?.getContext?.();
    if (!ctx?.extensionSettings || !document.body) return false;
    const instance = Symbol.for('worldPresetToolkit.active');
    if (document[instance]) return true;
    document[instance] = true;

    const settings = ctx.extensionSettings[key] = {
        ...worldDefaults,
        ...presetDefaults,
        ...ctx.extensionSettings[key],
    };
    if (settings.worldLayoutVersion !== 1) {
        applyWorldLayoutDefaults(settings);
        ctx.saveSettingsDebounced();
    }
    const world = createWorldTools(settings);
    const preset = createPresetTools(ctx, settings);
    const attachGroupedSelectors = () => getTransfer().then(module => module.initializeGroupedSelectors())
        .catch(error => console.error('[世界书与预设工具箱] 分组选择框初始化失败', error));
    const refreshWorldOrder = () => getTransfer().then(module => module.refreshWorldOrder())
        .catch(error => console.error('[世界书与预设工具箱] 条目排序刷新失败', error));
    const save = () => {
        ctx.saveSettingsDebounced();
        update();
    };

    const tabs = element('nav', { className: 'wpt-tabs', ariaLabel: '工具分类' });
    const panel = element('div', { className: 'wpt-panel' });
    const transferSettings = element('div', { className: 'wpt-transfer-settings' });
    const transferTab = element('div', {},
        element('div', { className: 'wpt-transfer-actions' },
            button('预设转移', async () => (await getTransfer()).openTransfer('preset')),
            button('世界书转移', async () => (await getTransfer()).openTransfer('worldbook'))),
        transferSettings);
    const themePanel = element('div');

    const pages = [
        ['世界书', () => world.render(save, refreshWorldOrder)],
        ['预设', () => preset.render(save)],
        ['转移', () => transferTab],
        ['美化', () => themePanel],
    ];
    let selected = 0;
    const pageNodes = pages.map(([name], index) => element('section', { ariaLabel: name, hidden: index > 0 }));
    pageNodes[pages.findIndex(([name]) => name === '转移')].append(transferTab);
    panel.append(...pageNodes);
    for (const [index, [name]] of pages.entries()) {
        tabs.append(button(name, () => showPage(index)));
    }

    function showPage(index) {
        selected = index;
        if (!pageNodes[index].firstElementChild) pageNodes[index].append(pages[index][1]());
        for (const [position, tab] of Array.from(tabs.children).entries()) {
            tab.setAttribute('aria-pressed', String(position === index));
            pageNodes[position].hidden = position !== index;
        }
        if (pages[index][0] === '转移') void loadTransferSettings();
        if (pages[index][0] === '美化') void getTransfer().then(module => module.mountThemeLibrary(themePanel)).catch(error => {
            themePanel.textContent = error.message;
        });
    }

    function mountMenu() {
        mountFloorMenu(openFloorManager);
        const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
        if (!host || document.getElementById(drawerId)) return;
        const toggle = element('div', { className: 'inline-drawer-toggle inline-drawer-header interactable', tabIndex: 0 },
            element('b', { textContent: title }), element('span', { className: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }));
        toggle.setAttribute('role', 'button');
        toggle.addEventListener('click', () => showPage(selected));
        const content = element('div', { className: 'inline-drawer-content' }, tabs, panel);
        host.append(element('div', { className: 'inline-drawer', id: drawerId }, toggle, content));
    }

    async function loadTransferSettings() {
        try {
            (await getTransfer()).initializeTransfer(transferSettings);
        } catch (error) {
            console.error('[世界书与预设工具箱] 预设转移初始化失败', error);
        }
    }

    async function removeLegacyWorldbookShortcut() {
        const api = globalThis.quickReplyApi;
        if (!api?.listSets || !api.getQrByLabel || !api.deleteQuickReply) return;
        for (const name of await api.listSets()) {
            // Only remove the shortcut created by the retired integration.
            let reply;
            try { reply = await api.getQrByLabel(name, '世界书常用'); } catch { continue; }
            if (reply?.message?.trim() === '/pt-wb-common') await api.deleteQuickReply(name, '世界书常用');
        }
    }

    function update() {
        mountMenu();
        world.update();
        preset.update();
    }

    let frame = 0;
    let worldDirty = false;
    let presetDirty = false;
    function schedule(worldChanged = true, presetChanged = true) {
        worldDirty ||= worldChanged;
        presetDirty ||= presetChanged;
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            mountMenu();
            if (worldDirty) world.update();
            if (presetDirty) preset.update();
            worldDirty = presetDirty = false;
        });
    }

    new MutationObserver(records => {
        let changedWorld = false;
        let changedPreset = false;
        let promptRowsChanged = false;
        for (const { target, addedNodes, removedNodes } of records) {
            if (!(target instanceof Element)) continue;
            if (!promptRowsChanged && target.id === 'completion_prompt_manager_list') {
                promptRowsChanged = [...addedNodes, ...removedNodes].some(node => node.matches?.('li[data-pm-identifier]'));
            }
            if (target.closest('.cm-editor, .wpt-editor, .select2-dropdown, .prompt_manager_prompt_tokens, .wpt-row-extra, .wpt-group-header, .wpt-prompt-toolbar, .wpt-favorite-group, #st-native-regex-panel, #st-native-entry-states-panel')) continue;
            const inserted = [...addedNodes].filter(node => node.nodeType === 1);
            if (!changedWorld && (target.id === 'world_popup_entries_list' || (inserted.length && target.closest('#world_popup_entries_list') &&
                inserted.some(node => node.matches('input, select, textarea, .world_entry_edit') || node.querySelector('input, select, textarea'))))) changedWorld = true;
            if (!changedWorld && target.closest('#WorldInfo, #world_popup') && [...addedNodes].some(node => node.nodeType === 1 &&
                (node.id === 'world_popup_entries_list' || node.querySelector('#world_popup_entries_list')))) changedWorld = true;
            if (!changedPreset && inserted.length && target.closest('#completion_prompt_manager, #openai_settings') &&
                inserted.some(node => !node.matches('.wpt-row-extra, .wpt-group-header, .wpt-prompt-toolbar, .wpt-favorite-group, .prompt_manager_prompt_tokens, .wpt-native-collapse'))) changedPreset = true;
            if (!changedPreset && inserted.some(node => node.id === 'completion_prompt_manager'
                || node.id === 'completion_prompt_manager_list' || node.querySelector('#completion_prompt_manager_list'))) changedPreset = true;
            if (changedWorld && promptRowsChanged) break;
        }
        // A preset change event can precede the native async row refresh. Reconcile
        // the final rows before paint, ignoring our own buttons and group headers.
        changedPreset ||= promptRowsChanged;
        const floorMenuReady = document.getElementById('extensionsMenu') &&
            !document.querySelector('#wpt-floor-manager, #bai_bai_toolkit_floor_directory_button');
        if (changedWorld || changedPreset || floorMenuReady || !document.getElementById(drawerId)) schedule(changedWorld, changedPreset);
    }).observe(document.body, { childList: true, subtree: true });

    for (const type of ['APP_READY', 'SETTINGS_LOADED', 'OAI_PRESET_CHANGED_AFTER', 'CHAT_CHANGED']) {
        const event = ctx.eventTypes?.[type];
        if (event) ctx.eventSource.on(event, () => {
            schedule();
            if (type === 'APP_READY' || type === 'SETTINGS_LOADED') void attachGroupedSelectors();
            if (type === 'APP_READY') void removeLegacyWorldbookShortcut().catch(error => console.warn('[世界书与预设工具箱] 旧快捷回复清理失败', error));
            if (type === 'APP_READY' && ctx.getPresetManager?.('openai')) {
                void loadTransferSettings();
            }
        });
    }
    update();
    void attachGroupedSelectors();
    return true;
}

if (!start()) {
    const timer = setInterval(() => {
        if (start()) clearInterval(timer);
    }, 250);
    setTimeout(() => clearInterval(timer), 15000);
}
