import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresetGroups } from '../modules/preset-groups.js';

test('原生收集条目只读取一次分组，切换预设和异常退出都不会沿用禁用状态', t => {
    const previous = globalThis.document;
    globalThis.document = new EventTarget();
    t.after(() => {
        if (previous) globalThis.document = previous;
        else delete globalThis.document;
    });

    let reads = 0;
    let selected = 'A';
    const muted = { baibaiToolkit: { presetPromptGroups: {
        groups: [{ id: 'g', enabled: false }], prompts: { a: 'g', b: 'g' },
    } } };
    const manager = {
        getSelectedPresetName: () => selected,
        getPresetList: () => ({ settings: { preset_settings_openai: selected } }),
        getCompletionPresetByName: () => ({ prompts: [] }),
        readPresetExtensionField: () => {
            reads++;
            return selected === 'A' ? muted : {};
        },
    };
    const order = [...'abcd'].map(identifier => ({ identifier, enabled: identifier !== 'b' }));
    const pm = {
        activeCharacter: { id: 1 },
        getPromptOrderForCharacter: () => order,
        isPromptDisabledForActiveCharacter: id => id === 'd',
        getPromptCollection(fail) {
            if (fail) throw new Error('native error');
            return order.map(entry => [entry.enabled, this.isPromptDisabledForActiveCharacter(entry.identifier)]);
        },
    };
    const settings = { promptTools: false };
    const groups = createPresetGroups({ getPresetManager: () => manager }, settings, () => pm);
    const host = { querySelector: () => null, querySelectorAll: () => [] };
    groups.render({ ...host, closest: () => host, classList: { contains: () => false, toggle() {} } });
    assert.equal(reads, 0);
    settings.promptTools = true;
    assert.deepEqual(pm.getPromptCollection(), [[false, true], [false, true], [true, false], [true, true]]);
    assert.equal(reads, 1);
    assert.deepEqual(order.map(item => item.enabled), [true, false, true, true]);

    assert.throws(() => pm.getPromptCollection(true), /native error/);
    assert.deepEqual(order.map(item => item.enabled), [true, false, true, true]);
    selected = 'B';
    assert.equal(pm.isPromptDisabledForActiveCharacter('a'), false);
    assert.deepEqual(pm.getPromptCollection(), [[true, false], [false, false], [true, false], [true, true]]);
    selected = 'A';
    assert.equal(pm.isPromptDisabledForActiveCharacter('a'), true);
    settings.promptTools = false;
    assert.equal(pm.isPromptDisabledForActiveCharacter('a'), false);
});
