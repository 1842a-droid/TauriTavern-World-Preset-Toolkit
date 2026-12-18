import test from 'node:test';
import assert from 'node:assert/strict';
import { observePanels } from '../modules/panel-observers.js';
import { initPresetStitchAutomation } from '../src/transfer/features/preset-stitch-automation.js';

function stub(t, key, value) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, key, original);
        else delete globalThis[key];
    });
}

test('面板就绪后不监听聊天子树，局部编辑只更新对应条目，重建时释放旧列表', t => {
    const body = {};
    const elements = new Map([
        'world_popup_entries_list', 'completion_prompt_manager', 'openai_settings', 'extensions_settings2',
        'extensionsMenu', 'world_info', 'world_editor_select', 'settings_preset_openai', 'openai_api-presets',
        'themes', 'wpt-settings-drawer', 'wpt-floor-manager',
    ].map(id => [id, { id, parentElement: body }]));
    const getElementById = id => elements.get(id) ?? null;
    stub(t, 'document', { getElementById, body });
    const observers = [];
    stub(t, 'MutationObserver', class {
        constructor(cb) { this.cb = cb; this.targets = new Map(); observers.push(this); }
        observe(node, options) { this.targets.set(node, options); }
        disconnect() { this.targets.clear(); }
    });
    const schedule = t.mock.fn();
    const remount = t.mock.fn();
    observePanels(schedule, remount);
    const panel = id => observers.find(o => o.targets.get(getElementById(id))?.subtree);
    const structure = observers.find(o => o.targets.has(body));
    assert.ok(observers.every(o => !o.targets.get(body)?.subtree));
    const prompts = panel('completion_prompt_manager');
    const tokens = { closest: selector => selector.includes('.prompt_manager_prompt_tokens') };
    prompts.cb([{ target: tokens, addedNodes: [{}] }]);
    assert.equal(schedule.mock.callCount(), 0);
    const nativeRow = { matches: selector => selector === 'li[data-pm-identifier]' };
    prompts.cb([{ target: { id: 'completion_prompt_manager_list' }, addedNodes: [], removedNodes: [nativeRow] }]);
    assert.deepEqual(schedule.mock.calls[0].arguments, [false, true]);

    const list = getElementById('world_popup_entries_list');
    const world = panel(list.id);
    const row = { classList: { contains: name => name === 'world_entry' } };
    const input = { nodeType: 1, matches: selector => selector.includes('input') };
    const edit = { target: { closest: () => row }, addedNodes: [input] };
    world.cb([edit, edit, { target: list, addedNodes: [row] }]);
    assert.deepEqual(schedule.mock.calls[1].arguments, [true, false, new Set([row])]);
    elements.delete(list.id);
    structure.cb();
    assert.equal(world.targets.has(list), false);
    assert.equal(structure.targets.get(body).subtree, true);
    elements.set(list.id, { ...list });
    structure.cb();
    assert.equal(remount.mock.callCount(), 2);
    assert.equal(panel(list.id), world);
    assert.ok(observers.every(o => !o.targets.get(body)?.subtree));
});

test('自动迁移只响应预设事件，合并连续通知，空闲时没有定时轮询', t => {
    const handlers = new Map();
    const manager = {
        getSelectedPresetName: () => 'Example',
        getPresetList: t.mock.fn(() => ({ preset_names: ['Example'] })),
        savePreset: async () => {},
    };
    const ctx = {
        mainApi: 'openai',
        getPresetManager: api => api === 'openai' ? manager : null,
        eventTypes: { OAI_PRESET_CHANGED_AFTER: 'switched' },
        eventSource: { on: (name, callback) => handlers.set(name, callback) },
    };
    stub(t, 'window', { SillyTavern: { getContext: () => ctx } });
    const pending = new Set();
    stub(t, 'setInterval', () => assert.fail('unexpected interval'));
    stub(t, 'setTimeout', callback => { pending.add(callback); return callback; });
    stub(t, 'clearTimeout', callback => pending.delete(callback));
    initPresetStitchAutomation();
    initPresetStitchAutomation();
    assert.equal(pending.size, 0);
    assert.equal(manager.getPresetList.mock.callCount(), 1);
    handlers.get('switched')();
    handlers.get('preset_changed')();
    assert.equal(pending.size, 1);
    const [flush] = pending;
    pending.clear();
    flush();
    assert.equal(manager.getPresetList.mock.callCount(), 2);
    assert.equal(pending.size, 0);
});
