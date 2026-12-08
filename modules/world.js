import { mountDrag, styleSortable } from './drag.js';
import { element, section, setting, text } from './ui.js';

const fields = [
    ['additional', '额外匹配来源', '[data-i18n="Additional Matching Sources"]', '.inline-drawer'],
    ['key', '主要关键字', '[name="key"]', '[name="keywordsAndLogicBlock"] > div'],
    ['logic', '选择性逻辑', '[name="entryLogicType"]', '[name="keywordsAndLogicBlock"] > div'],
    ['secondary', '可选过滤器', '[name="keysecondary"]', '[name="keywordsAndLogicBlock"] > div'],
    ['character', '角色与标签过滤', '[name="characterFilter"]', '.flex4, .flex5'],
    ['triggers', '生成触发器', '[name="triggers"]', '.flex4, .flex5'],
    ['depth', '扫描深度', '[name="scanDepth"]'],
    ['case', '区分大小写', '[name="caseSensitive"]'],
    ['words', '完整单词', '[name="matchWholeWords"]'],
    ['scoring', '分组评分', '[name="useGroupScoring"]'],
    ['automation', '自动化 ID', '[name="automationId"]'],
    ['recursionLevel', '递归等级', '[name="delayUntilRecursionLevel"]'],
    ['groups', '包含组', '[name="group"], [name="groupOverride"]'],
    ['weight', '组权重', '[name="groupWeight"]'],
    ['sticky', '粘性', '[name="sticky"]'],
    ['cooldown', '冷却', '[name="cooldown"]'],
    ['delay', '延迟', '[name="delay"]'],
    ['exclude', '不可递归', '[name="excludeRecursion"]', 'label'],
    ['prevent', '防止进一步递归', '[name="preventRecursion"]', 'label'],
    ['delayRecursion', '延迟到递归', '[name="delay_until_recursion"]', 'label'],
    ['budget', '忽略预算', '[name="ignoreBudget"]', 'label'],
    ['bottom', '底部旧版控件', '[name="WIEntryBottomControls"]', '[name="WIEntryBottomControls"]'],
];

export const worldDefaults = {
    slimWorld: false,
    worldDrag: 'off',
    worldClone: false,
    worldAppend: true,
    worldAutoScroll: true,
    worldEdge: 64,
    worldMinSpeed: 3,
    worldSpeed: 18,
    ...Object.fromEntries(fields.map(([id]) => [`worldHide_${id}`, false])),
};

export function createWorldTools(settings) {
    const attached = new WeakSet();
    const marked = new Set();
    let lastSlim = '';

    const customOrder = () => document.querySelector('#world_info_sort_order option:checked')?.dataset.rule === 'custom';
    const inSearch = () => [...document.querySelectorAll('#world_info_search, #world_popup_search')].some(input => input.value.trim());

    function update() {
        const list = document.getElementById('world_popup_entries_list');
        if (!list) return;
        if (!attached.has(list)) {
            attached.add(list);
            mountDrag(list, '.world_entry', () => ({
                mode: settings.worldDrag, handleOnly: true, autoScroll: settings.worldAutoScroll,
                edge: settings.worldEdge, minSpeed: settings.worldMinSpeed, speed: settings.worldSpeed,
            }), () => customOrder() && !inSearch());
        }
        list.classList.toggle('wpt-world-line', settings.worldDrag === 'line' && customOrder());
        styleSortable(list, customOrder() ? settings.worldDrag : 'off', settings.worldClone, settings.worldAppend);

        const mask = settings.slimWorld ? fields.filter(([id]) => settings[`worldHide_${id}`]) : [];
        const signature = mask.map(([id]) => id).join(',');
        if (!signature && lastSlim === signature) return;
        const next = new Set();
        for (const control of list.querySelectorAll(mask.map(([, , selector]) => selector).join(',') || '.wpt-no-controls')) {
            const entry = control.closest('.world_entry');
            for (const [, , selector, wrapper] of mask) {
                if (!entry || !control.matches(selector)) continue;
                const clear = control.closest(wrapper ?? '.world_entry_form_control, label, .flex1') ?? control;
                if (clear !== entry && entry.contains(clear) && !clear.querySelector('[name="content"]')) next.add(clear);
            }
        }
        for (const previous of marked) if (!next.has(previous)) previous.classList.remove('wpt-hidden');
        marked.clear();
        for (const target of next) {
            target.classList.add('wpt-hidden');
            marked.add(target);
        }
        lastSlim = signature;
    }

    function render(save) {
        const rows = element('div', { className: 'wpt-grid' },
            ...fields.map(([id, label]) => setting(settings, `worldHide_${id}`, label, save)));
        return element('div', {},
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
