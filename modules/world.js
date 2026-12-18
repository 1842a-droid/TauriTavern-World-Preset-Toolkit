import { mountDrag, styleSortable } from './drag.js?v=1.8.0';
import { layoutWorldCards } from './world-mobile.js';
import { mountWorldReplace } from './world-replace.js';
import { element, section, setting, text } from './ui.js?v=1.8.0';

const fields = [
    ['additional', '额外匹配来源', 'input[name="matchCharacterDescription"]', '.inline-drawer'],
    ['key', '主要关键字', '[name="key"]', '[name="keywordsAndLogicBlock"] > div'],
    ['logic', '选择性逻辑', '[name="entryLogicType"]', '[name="keywordsAndLogicBlock"] > div'],
    ['secondary', '可选过滤器', '[name="keysecondary"]', '[name="keywordsAndLogicBlock"] > div'],
    ['character', '角色与标签过滤', '[name="characterFilter"]', '.flex4, .flex5'],
    ['triggers', '筛选生成触发器', 'select[name="triggers"]', '.flex4, .flex5'],
    ['probability', '触发概率', 'input[name="probability"]', '.probabilityContainer, .world_entry_form_control'],
    ['depth', '扫描深度', '[name="scanDepth"]'],
    ['entryDepth', '条目顶部的插入深度', 'input[name="depth"]', '.world_entry_form_control'],
    ['case', '区分大小写', '[name="caseSensitive"]'],
    ['words', '完整单词', '[name="matchWholeWords"]'],
    ['scoring', '分组评分', '[name="useGroupScoring"]'],
    ['automation', '自动化 ID', '[name="automationId"]'],
    ['recursionLevel', '递归等级', '[name="delayUntilRecursionLevel"]'],
    ['groups', '包含组', '[name="group"], [name="groupOverride"]', '.flex4'],
    ['weight', '组权重', '[name="groupWeight"]', '.flex2'],
    ['sticky', '粘性', '[name="sticky"]', '.flex2'],
    ['cooldown', '冷却', '[name="cooldown"]', '.flex2'],
    ['delay', '延迟', '[name="delay"]', '.flex2'],
    ['exclude', '不可递归', '[name="excludeRecursion"]', 'label'],
    ['prevent', '防止进一步递归', '[name="preventRecursion"]', 'label'],
    ['delayRecursion', '延迟到递归', '[name="delay_until_recursion"]', 'label'],
    ['budget', '忽略预算', '[name="ignoreBudget"]', 'label'],
    ['bottom', '底部旧版控件', '[name="WIEntryBottomControls"]', '[name="WIEntryBottomControls"]'],
];

export const worldDefaults = {
    slimWorld: false,
    worldGroupsFirst: true,
    worldEnabledFirst: false,
    worldDrag: 'off',
    worldClone: false,
    worldAppend: true,
    worldAutoScroll: true,
    worldEdge: 64,
    worldMinSpeed: 3,
    worldSpeed: 18,
    ...Object.fromEntries(fields.map(([id]) => [`worldHide_${id}`, false])),
};

export function applyWorldLayoutDefaults(settings) {
    if (settings.worldLayoutVersion === 1) return;
    settings.slimWorld = true;
    for (const field of ['triggers', 'probability', 'groups', 'weight', 'sticky', 'cooldown', 'delay']) settings[`worldHide_${field}`] = true;
    settings.worldLayoutVersion = 1;
}

export function createWorldTools(settings) {
    const attached = new WeakSet();
    // Dropping a page must also release its controls, even without a subsequent render.
    const marked = new WeakMap();
    const mobile = window.matchMedia('(max-width: 768px)');
    mobile.addEventListener('change', () => update());

    const customOrder = () => document.querySelector('#world_info_sort_order option:checked')?.dataset.rule === 'custom';
    const inSearch = () => [...document.querySelectorAll('#world_info_search, #world_popup_search')].some(input => input.value.trim());

    function enableDepthInput(input) {
        if (input.disabled) input.disabled = false;
        input.style.removeProperty('visibility');
        if (!input.placeholder) input.placeholder = '4';
    }

    function update(changedEntries) {
        const list = document.getElementById('world_popup_entries_list');
        if (!list) return;
        if (!attached.has(list)) {
            changedEntries = undefined;
            attached.add(list);
            mountWorldReplace(list);
            const $ = globalThis.jQuery ?? globalThis.$;
            $(list).on('input.wptDepth change.wptDepth', 'select[name="position"]', function () {
                const depth = this.closest('.WIEnteryHeaderControls')?.querySelector('input[name="depth"]');
                if (depth) enableDepthInput(depth);
            });
            mountDrag(list, '.world_entry', () => ({
                mode: settings.worldDrag, handleOnly: true, autoScroll: settings.worldAutoScroll,
                edge: settings.worldEdge, minSpeed: settings.worldMinSpeed, speed: settings.worldSpeed,
            }), () => customOrder() && !inSearch(), {
                acceptRow: (item, row) => {
                    if (!settings.worldGroupsFirst && !settings.worldEnabledFirst) return true;
                    return item.dataset.ptWiGroup === row.dataset.ptWiGroup && (!settings.worldEnabledFirst ||
                        item.classList.contains('disabledWIEntry') === row.classList.contains('disabledWIEntry'));
                },
            });
        }
        const custom = customOrder();
        list.classList.toggle('wpt-world-line', settings.worldDrag === 'line' && custom);
        styleSortable(list, custom ? settings.worldDrag : 'off', settings.worldClone, settings.worldAppend);
        const mask = settings.slimWorld ? fields.filter(([id]) => settings[`worldHide_${id}`]) : [];
        for (const entry of changedEntries ?? list.querySelectorAll('.world_entry')) {
            if (changedEntries && !list.contains(entry)) continue;
            layoutWorldCards(entry, mobile.matches);
            // Keep TT's depth control usable even when switching positions.
            for (const input of entry.querySelectorAll('input[name="depth"]')) enableDepthInput(input);
            applyLayout(entry, mask);
        }
    }

    function applyLayout(entry, mask) {
        const previous = marked.get(entry);
        if (!mask.length && !previous) return;
        const next = new Set();
        for (const [, , selector, wrapper] of mask) {
            for (const control of entry.querySelectorAll(selector)) {
                const clear = (wrapper && control.closest(wrapper)) || control.closest('.world_entry_form_control')
                    || control.closest('.range-block-range')?.parentElement || control;
                if (clear !== entry && entry.contains(clear) && !clear.querySelector('[name="content"]')) next.add(clear);
            }
        }
        if (next.size) {
            for (const row of entry.querySelectorAll('.world_entry_edit > .flex-container.wide100p.flexGap10, [name="keywordsAndLogicBlock"], [name="perEntryOverridesBlock"]')) {
                if (row.children.length && [...row.children].every(child => next.has(child))) next.add(row);
            }
        }
        if (previous) for (const node of previous) if (!next.has(node)) node.classList.remove('wpt-hidden');
        for (const node of next) if (!node.classList.contains('wpt-hidden')) node.classList.add('wpt-hidden');
        if (next.size) marked.set(entry, next);
        else marked.delete(entry);
    }

    function render(save, onSortChange) {
        const saveSort = () => {
            save();
            onSortChange();
        };
        const rows = element('div', { className: 'wpt-grid' },
            ...fields.map(([id, label]) => setting(settings, `worldHide_${id}`, label, save)));
        return element('div', { className: 'wpt-world-settings' },
            section('条目排序',
                setting(settings, 'worldGroupsFirst', '分组优先', saveSort),
                text('所有分组集中在上方，未分组条目排在下方。'),
                setting(settings, 'worldEnabledFirst', '开启条目优先', saveSort),
                text('每组内和未分组区都先排开启的条目。同一状态下沿用标题、深度或自定义等当前排序。')),
            section('条目界面',
                setting(settings, 'slimWorld', '精简世界书编辑面板', save),
                text('勾选要从编辑器隐藏的字段。字段值和触发逻辑保留。'), rows),
            section('拖拽排序',
                setting(settings, 'worldDrag', '拖拽方式', save, [['off', '酒馆默认'], ['line', '指示线'], ['native', '轻量跟随']]),
                setting(settings, 'worldClone', '跟随模式复制条目外观', save),
                setting(settings, 'worldAppend', '跟随拖拽块浮在面板上方', save),
                setting(settings, 'worldAutoScroll', '指示线靠近边缘时滚动', save),
                element('div', { className: 'wpt-grid' },
                    setting(settings, 'worldEdge', '滚动触发距离（像素）', save),
                    setting(settings, 'worldMinSpeed', '最低滚动速度', save),
                    setting(settings, 'worldSpeed', '最高滚动速度', save)),
                text('在世界书选择「自定义排序」后使用拖拽手柄。')));
    }
    return { render, update };
}
