const nativePromptParts = '#completion_prompt_manager_list, li[data-pm-identifier], .prompt_manager_prompt_controls, .prompt-manager-edit-action, #completion_prompt_manager_popup_entry_form_prompt';
const worldControls = '.world_entry_edit, input, select, textarea';

function affectsPrompts(records) {
    for (const { target, addedNodes, removedNodes } of records) {
        if (target.id === 'completion_prompt_manager_list') {
            for (const node of addedNodes) if (node.matches?.('li[data-pm-identifier]')) return true;
            for (const node of removedNodes) if (node.matches?.('li[data-pm-identifier]')) return true;
            continue;
        }
        if (target.id === 'openai_settings') {
            for (const node of addedNodes) if (node.nodeType === 1 && !node.matches('.wpt-native-collapse, .wpt-preset-recovery, .select2-container')) return true;
            continue;
        }
        if (!addedNodes.length || target.closest('.prompt_manager_prompt_tokens, .cm-editor, .wpt-editor, .wpt-row-extra, .wpt-favorite-group, .wpt-group-header, .wpt-prompt-toolbar')) continue;
        for (const node of addedNodes) {
            if (node.nodeType !== 1 || node.matches('.pt-entry-more-btn, .wpt-row-extra, .wpt-prompt-toolbar, .wpt-group-header, .wpt-favorite-group')) continue;
            if (node.matches(nativePromptParts) || node.querySelector(nativePromptParts)) return true;
        }
    }
    return false;
}

function changedWorldEntries(records, list) {
    const rows = new Set();
    for (const { target, addedNodes } of records) {
        if (!addedNodes.length) continue;
        if (target === list) {
            for (const node of addedNodes) if (node.classList?.contains('world_entry')) rows.add(node);
            continue;
        }
        const row = target.closest('.world_entry');
        if (!row || rows.has(row)) continue;
        for (const node of addedNodes) {
            if (node.nodeType !== 1 || node.matches('.wpt-world-footer, .select2-container')) continue;
            if (node.matches(worldControls) || node.querySelector(worldControls)) {
                rows.add(row);
                break;
            }
        }
    }
    return rows;
}

// Observe the two editors separately. A chat rerender must never walk the new
// message tree or schedule layout work. Track host replacements via their parents.
export function observePanels(schedule, onRemount) {
    let list, prompts, settings, drawer, menu;
    const selectorIds = ['world_info', 'world_editor_select', 'settings_preset_openai', 'openai_api-presets', 'themes'];
    let selectors;
    const byId = id => document.getElementById(id);
    const worldObserver = new MutationObserver(records => {
        const entries = changedWorldEntries(records, list);
        if (entries.size) schedule(true, false, entries);
    });
    const promptObserver = new MutationObserver(records => {
        if (affectsPrompts(records)) schedule(false, true);
    });
    const structure = new MutationObserver(() => {
        const worldChanged = list !== byId('world_popup_entries_list');
        const presetChanged = prompts !== byId('completion_prompt_manager') || settings !== byId('openai_settings');
        const menusChanged = menu !== byId('extensionsMenu') || drawer !== drawerHost();
        const selectorsChanged = selectorIds.some((id, index) => byId(id) !== selectors[index]);
        if (worldChanged || presetChanged || menusChanged || selectorsChanged) {
            attach(worldChanged, presetChanged);
            if (worldChanged || presetChanged || selectorsChanged) onRemount();
            schedule(worldChanged, presetChanged);
        } else if ((drawer && !byId('wpt-settings-drawer')) ||
            (menu && !byId('wpt-floor-manager') && !byId('bai_bai_toolkit_floor_directory_button'))) {
            schedule(false, false);
        }
    });
    function drawerHost() {
        return byId('extensions_settings2') ?? byId('extensions_settings');
    }
    function attach(worldChanged, presetChanged) {
        structure.disconnect();
        list = byId('world_popup_entries_list');
        prompts = byId('completion_prompt_manager');
        settings = byId('openai_settings');
        drawer = drawerHost();
        menu = byId('extensionsMenu');
        selectors = selectorIds.map(byId);
        if (worldChanged) {
            worldObserver.disconnect();
            if (list) worldObserver.observe(list, { childList: true, subtree: true });
        }
        if (presetChanged) {
            promptObserver.disconnect();
            if (prompts) promptObserver.observe(prompts, { childList: true, subtree: true });
            if (settings) promptObserver.observe(settings, { childList: true });
        }

        // Until the host finishes mounting, only compare element identities.
        // Once ready, chat, token counters and other unrelated subtrees are excluded.
        if (!list || !prompts || !drawer || !menu || selectors.includes(null)) {
            structure.observe(document.body, { childList: true, subtree: true });
            return;
        }
        const parents = new Set([drawer, menu]);
        for (const node of [list, prompts, settings, drawer, menu, ...selectors]) {
            for (let parent = node?.parentElement; parent; parent = parent.parentElement) parents.add(parent);
        }
        for (const parent of parents) structure.observe(parent, { childList: true });
    }
    attach(true, true);
}
