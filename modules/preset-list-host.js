const listSelector = 'ul#completion_prompt_manager_list';
const vueHost = '.bai-bai-preset-vue-list-host';
const oldGroupNodes = '.bai-bai-preset-group, .bai-bai-preset-group-header, .bai-bai-preset-favorites, .bai-bai-preset-global-library, .bai-bai-preset-favorite-prompt, .pt-entry-group-header, .pt-entry-group-wrapper, .wpt-group-header:not([data-wpt-group-header])';
const scheduled = new WeakSet();

function hasLiveForeignLayout(list, ctx) {
    const wrapper = list?.closest(vueHost);
    if (!wrapper?.__vue_app__) return false;
    const disabled = ctx?.extensionSettings?.disabledExtensions;
    const standaloneDisabled = Array.isArray(disabled) && disabled.some(id => /(^|\/)st-baibai-tools(?:-main|-master)?$|^柏宝箱$/i.test(String(id)));
    if (!standaloneDisabled) return true;
    // A disabled extension may leave its component mounted until the WebView reloads.
    try { wrapper.__vue_app__.unmount(); }
    catch (error) { console.warn('[世界书与预设工具箱] 无法卸载旧的分组视图', error); }
    return Boolean(wrapper.__vue_app__);
}

export function getPresetListView(pm, ctx) {
    const managed = pm?.listElement;
    const host = (managed?.isConnected && managed.closest('#completion_prompt_manager'))
        || document.getElementById('completion_prompt_manager');
    if (!host) return {};
    const candidates = Array.from(document.querySelectorAll(`#completion_prompt_manager ${listSelector}`));
    const live = candidates.find(list => hasLiveForeignLayout(list, ctx));
    const lists = candidates.filter(list => list.isConnected);
    const native = lists.includes(managed) && !managed.closest(vueHost) ? managed
        : lists.find(list => host.contains(list) && !list.closest(vueHost)) ?? lists.find(list => !list.closest(vueHost));
    const list = live ?? native ?? lists[0];
    if (!list) {
        const emptyWrapper = host.querySelector(vueHost);
        if (!emptyWrapper || emptyWrapper.__vue_app__ || !pm?.render) return {};
        emptyWrapper.remove();
        pm.render(false);
        return {};
    }
    for (const candidate of lists) candidate.classList.toggle('wpt-duplicate-list', candidate !== list);
    if (live) return { list, foreign: true };

    const wrapper = list.closest(vueHost);
    // A restored mobile panel may put its cached group cards next to the UL, or nest them in a wrapper.
    const obsolete = Array.from(host.querySelectorAll(oldGroupNodes)).filter(node => !node.parentElement?.closest(oldGroupNodes));
    if (!pm && (wrapper || obsolete.length)) return { list, foreign: true };
    if (wrapper) wrapper.replaceWith(list);
    for (const candidate of lists) {
        const stale = candidate.closest(vueHost);
        if (candidate !== list && stale && !stale.__vue_app__) stale.remove();
    }
    if (pm && (wrapper || lists.length > 1 && managed !== list)) pm.listElement = list;
    if (!obsolete.length && !wrapper) return { list, foreign: false };

    const present = new Set([...list.querySelectorAll(':scope > li[data-pm-identifier]')].map(row => row.dataset.pmIdentifier));
    const expected = new Set((pm?.activeCharacter ? pm.getPromptOrderForCharacter(pm.activeCharacter) : []).map(entry => entry.identifier));
    let needsNativeRender = Boolean(wrapper) || [...expected].some(id => !present.has(id));
    for (const block of obsolete) {
        const originalRows = block.querySelectorAll('li[data-pm-identifier]:not([data-preset-favorite-mirror])');
        for (const row of originalRows) {
            if (present.has(row.dataset.pmIdentifier) || !expected.has(row.dataset.pmIdentifier)) continue;
            present.add(row.dataset.pmIdentifier);
            row.hidden = false;
            list.append(row);
            needsNativeRender = true;
        }
        block.remove();
    }
    if (needsNativeRender && pm?.render && !scheduled.has(list)) {
        scheduled.add(list);
        queueMicrotask(() => {
            scheduled.delete(list);
            if (list.isConnected && pm.listElement === list) pm.render(false);
        });
    }
    return { list, foreign: false };
}
