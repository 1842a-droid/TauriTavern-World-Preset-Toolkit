import { planGroupTransfer, readGroupData } from './group-data.js';
import { button, element, notify, select, setText } from './ui.js';

export function mountGroupTransfer(modal, getContext) {
    const actionArea = modal.querySelector('.action-section');
    if (!actionArea || modal.querySelector('.wpt-group-transfer')) return;
    const ctx = getContext();
    if (ctx?.mainApi !== 'openai') return;
    const manager = ctx.getPresetManager('openai');
    if (!manager) return;
    const left = modal.querySelector('#left-preset');
    const right = modal.querySelector('#right-preset');
    const direction = select([['left', '左 → 右'], ['right', '右 → 左']], 'left');
    const group = select([], '');
    direction.setAttribute('aria-label', '整组转移方向');
    group.setAttribute('aria-label', '要转移的柏宝箱分组');
    const status = element('span', { className: 'wpt-group-transfer-status', role: 'status' });
    const copy = button('复制整组', () => execute(false));
    const move = button('移动整组', () => execute(true));
    const panel = element('details', { className: 'wpt-group-transfer' },
        element('summary', { textContent: '按分组转移' }),
        element('div', { className: 'wpt-controls' }, direction, group, copy, move),
        status);
    actionArea.append(panel);
    let busy = false;
    const pickNames = () => direction.value === 'left' ? [left.value, right.value] : [right.value, left.value];

    function read(name) {
        if (!name) return null;
        const stored = manager.getCompletionPresetByName(name);
        if (!stored) return null;
        if (name !== manager.getSelectedPresetName()) return structuredClone(stored);
        const live = manager.getPresetList().settings;
        if (!Array.isArray(live?.prompts) || !Array.isArray(live?.prompt_order)) return structuredClone(stored);
        return structuredClone({ ...stored, prompts: live.prompts, prompt_order: live.prompt_order, extensions: live.extensions ?? stored.extensions });
    }

    function refresh() {
        if (busy) return;
        const [from, to] = pickNames();
        const data = from && read(from);
        const groups = readGroupData(data?.extensions);
        const counts = new Map();
        for (const prompt of data?.prompts ?? []) {
            if (prompt.marker || prompt.system_prompt) continue;
            const id = groups.members.get(prompt.identifier);
            if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
        }
        const value = group.value;
        const options = groups.groups.filter(item => counts.has(item.id));
        group.replaceChildren(...options.map(item => element('option', { value: item.id, textContent: `${item.name}（${counts.get(item.id)}）` })));
        if (options.some(item => item.id === value)) group.value = value;
        group.disabled = !options.length;
        copy.disabled = move.disabled = !from || !to || from === to || !options.length;
        setText(status, !from || !to || from === to ? '请选择两个不同的预设。' :
            !options.length ? '源预设没有可转移的柏宝箱分组。' : '保留原条目顺序和开关状态。酒馆内置条目留在源预设。');
    }

    async function updateMemory(name, data) {
        const { presets, preset_names: names } = manager.getPresetList();
        const index = Array.isArray(names) ? names.indexOf(name) : names[name];
        if (Number.isInteger(index) && index >= 0) presets[index] = data;
        if (manager.getSelectedPresetName() !== name) return;
        const { promptManager } = await import('/scripts/openai.js');
        if (manager.getSelectedPresetName() !== name) return;
        const live = manager.getPresetList().settings;
        for (const key of ['extensions', 'prompts', 'prompt_order']) {
            live[key] = structuredClone(data[key]);
            if (promptManager?.serviceSettings) promptManager.serviceSettings[key] = live[key];
        }
        promptManager?.renderNowAndRefresh?.();
        ctx.saveSettingsDebounced();
    }

    async function execute(removeSource) {
        if (busy) return;
        const [from, to] = pickNames();
        if (!from || !to || from === to) throw new Error('请选择两个不同的预设。');
        const originalSource = read(from);
        const originalTarget = read(to);
        if (!originalSource || !originalTarget) throw new Error('预设已变化，请重新打开转移工具。');
        const plan = planGroupTransfer(originalSource, originalTarget, group.value, removeSource);
        busy = true;
        panel.classList.add('wpt-busy');
        copy.disabled = move.disabled = true;
        try {
            if (removeSource) {
                const message = `把 ${plan.count} 条分组条目从「${from}」移动到「${to}」？成功后会从源预设移除这些条目。`;
                const approved = ctx.callGenericPopup && ctx.POPUP_TYPE
                    ? await ctx.callGenericPopup(element('p', { textContent: message }), ctx.POPUP_TYPE.CONFIRM) === 1
                    : confirm(message);
                if (!approved) return;
                if (JSON.stringify(read(from)) !== JSON.stringify(originalSource) || JSON.stringify(read(to)) !== JSON.stringify(originalTarget)) {
                    throw new Error('确认期间预设发生变化，请重新选择分组。');
                }
            }
            await manager.savePreset(to, plan.target, { skipUpdate: true });
            if (removeSource) {
                try {
                    await manager.savePreset(from, plan.source, { skipUpdate: true });
                } catch (error) {
                    try {
                        await manager.savePreset(to, originalTarget, { skipUpdate: true });
                    } catch (rollbackError) {
                        await updateMemory(to, plan.target);
                        console.error('[世界书与预设工具箱] 整组转移回滚失败', rollbackError);
                        throw new Error('源预设保存失败，目标预设已收到一份副本。请重新打开预设核对后再操作。');
                    }
                    throw error;
                }
                await updateMemory(from, plan.source);
            }
            await updateMemory(to, plan.target);
            modal.querySelector('#load-entries')?.click();
            notify(`已${removeSource ? '移动' : '复制'} ${plan.count} 条${plan.skipped ? `，保留 ${plan.skipped} 条酒馆内置条目` : ''}`);
        } finally {
            busy = false;
            panel.classList.remove('wpt-busy');
            setTimeout(refresh, 0);
        }
    }

    direction.addEventListener('change', refresh);
    panel.addEventListener('toggle', refresh);
    for (const input of [left, right]) {
        input.addEventListener('change', refresh);
        globalThis.jQuery?.(input).on('change.wpt-group-transfer', refresh);
    }
    modal.querySelector('#load-entries')?.addEventListener('click', refresh);
    refresh();
}
