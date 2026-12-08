import { createWorldTools, worldDefaults } from './modules/world.js';
import { createPresetTools, presetDefaults } from './modules/presets.js';
import { button, element } from './modules/ui.js';

const key = 'worldPresetToolkit';
const title = '世界书与预设工具箱';
const menuId = 'wpt-menu';

function start() {
    const ctx = globalThis.SillyTavern?.getContext?.();
    if (!ctx?.extensionSettings || !document.body || document.getElementById('wpt-dialog')) return false;

    const settings = ctx.extensionSettings[key] = {
        ...worldDefaults,
        ...presetDefaults,
        ...ctx.extensionSettings[key],
    };
    const world = createWorldTools(settings);
    const preset = createPresetTools(ctx, settings);
    const save = () => {
        ctx.saveSettingsDebounced();
        update();
    };

    const heading = element('h2', { id: 'wpt-title', textContent: title });
    const tabs = element('nav', { className: 'wpt-tabs', ariaLabel: '工具分类' });
    const panel = element('div', { className: 'wpt-panel' });
    const dialog = element('dialog', { id: 'wpt-dialog' },
        element('header', { className: 'wpt-heading' }, heading, button('关闭', () => dialog.close())),
        tabs, panel);
    dialog.setAttribute('aria-labelledby', heading.id);
    document.body.append(dialog);

    const pages = [
        ['世界书', () => world.render(save)],
        ['预设', () => preset.render(save)],
        ['备份', () => preset.renderBackups(save)],
    ];
    let selected = 0;
    for (const [index, [name]] of pages.entries()) {
        tabs.append(button(name, () => showPage(index)));
    }

    function showPage(index) {
        selected = index;
        for (const [position, tab] of Array.from(tabs.children).entries()) {
            tab.setAttribute('aria-pressed', String(position === index));
        }
        panel.replaceChildren(pages[index][1]());
        panel.scrollTop = 0;
    }

    function open() {
        if (dialog.open) return;
        showPage(selected);
        dialog.showModal();
    }

    function mountMenu() {
        const menu = document.getElementById('extensionsMenu');
        if (!menu || document.getElementById(menuId)) return;
        const icon = element('span', { className: 'fa-solid fa-book-open extensionsMenuExtensionButton' });
        icon.setAttribute('aria-hidden', 'true');
        const item = element('div', { className: 'list-group-item flex-container flexGap5 interactable', tabIndex: 0 },
            icon, element('span', { textContent: title }));
        item.setAttribute('role', 'button');
        item.addEventListener('click', open);
        item.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            item.click();
        });
        menu.append(element('div', { id: menuId, className: 'extension_container' }, item));
    }

    function update() {
        mountMenu();
        world.update();
        preset.update();
    }

    let frame = 0;
    function schedule() {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            update();
        });
    }

    new MutationObserver(records => {
        if (!document.getElementById(menuId) || records.some(record => {
            const target = record.target;
            return target instanceof Element && target.closest('#completion_prompt_manager, #openai_settings, #world_popup_entries_list');
        })) schedule();
    }).observe(document.body, { childList: true, subtree: true });

    for (const type of ['APP_READY', 'SETTINGS_LOADED', 'OAI_PRESET_CHANGED_AFTER', 'CHAT_CHANGED']) {
        const event = ctx.eventTypes?.[type];
        if (event) ctx.eventSource.on(event, schedule);
    }
    update();
    return true;
}

if (!start()) {
    const timer = setInterval(() => {
        if (start()) clearInterval(timer);
    }, 250);
    setTimeout(() => clearInterval(timer), 15000);
}
