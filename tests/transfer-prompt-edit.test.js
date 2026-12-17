import test from 'node:test';
import assert from 'node:assert/strict';
import { getTransferPresetDraft, saveEntryChanges } from '../src/transfer/operations/entry-saving.js';
import { moveTransferPrompts } from '../src/transfer/operations/copy-move.js';
import { isCurrentActivePreset, syncNativePromptManagerIfActive } from '../src/transfer/preset/native-sync.js';

function fixture() {
    const preset = {
        prompts: ['a', 'b', 'c'].map(identifier => ({ identifier, name: '同名', content: identifier })),
        prompt_order: [
            { character_id: '100001', order: [
                { identifier: 'a', enabled: true },
                { identifier: 'b', enabled: false, extra: 123 },
                { identifier: 'c', enabled: true },
            ] },
            { character_id: 42, order: [{ identifier: 'a', enabled: false }] },
        ],
        extensions: {
            baibaiToolkit: {
                presetPromptGroups: {
                    groups: [{ id: 'g' }, { id: 'other' }],
                    prompts: { b: { groupId: 'g' } },
                },
                presetPromptFavorites: { promptIds: ['b'] },
            },
            regex_scripts: [{ id: 'original' }],
        },
    };
    const list = { settings: structuredClone(preset), presets: [preset], preset_names: { Example: 0 } };
    const manager = {
        getCompletionPresetByName: name => list.presets[list.preset_names[name]],
        getSelectedPresetName: () => 'Example',
        getPresetList: () => list,
        savePreset: async () => {},
    };
    return { manager, preset, list };
}

test('转移面板按标识编辑同名条目，保留活动顺序、分组和预设正则', async () => {
    const { manager, list, preset } = fixture();
    list.settings.prompt_order[0].order.reverse();
    const before = structuredClone(list.settings);
    await saveEntryChanges({ presetManager: manager }, 'Example', preset.prompts[1], { name: '同名', content: '编辑' });
    before.prompts[1].content = '编辑';
    assert.deepEqual(list.presets[0], before);
    assert.deepEqual(list.settings, before);
    assert.equal(preset.prompts[1].content, 'b');
});

test('无匹配标识、重名歧义或保存失败时，预设缓存和活动数据保持不变', async t => {
    t.mock.method(console, 'error', () => {});
    const { manager, list, preset } = fixture();
    const before = structuredClone(list);
    manager.savePreset = async () => { throw new Error('保存失败'); };
    const save = entry => saveEntryChanges({ presetManager: manager }, 'Example', entry, { name: '新标题' });
    await assert.rejects(save({ name: '同名', identifier: 'deleted' }), /未找到/);
    await assert.rejects(save({ name: '同名' }), /唯一/);
    await assert.rejects(save(preset.prompts[1]), /保存失败/);
    assert.deepEqual(list, before);
});

test('同侧排序只移动原顺序记录，保留开关、其他角色及分组，指定目标组才变更成员', () => {
    const { manager, list, preset } = fixture();
    manager.getSelectedPresetName = () => 'other';
    list.settings.prompts = [];
    const draft = getTransferPresetDraft(manager, 'Example');
    const selected = [preset.prompts[1]];
    const order = () => draft.prompt_order[0].order;
    moveTransferPrompts(draft, selected, null, 'top');
    assert.deepEqual(order()[0], preset.prompt_order[0].order[1]);
    moveTransferPrompts(draft, selected, null, 'bottom');
    assert.deepEqual(order()[2], preset.prompt_order[0].order[1]);
    moveTransferPrompts(draft, selected, 'a', null);
    assert.deepEqual(draft, preset);
    moveTransferPrompts(draft, selected, 'c', null, 'other');
    assert.equal(draft.extensions.baibaiToolkit.presetPromptGroups.prompts.b.groupId, 'other');
    assert.equal(preset.extensions.baibaiToolkit.presetPromptGroups.prompts.b.groupId, 'g');
    assert.deepEqual(order()[2], preset.prompt_order[0].order[1]);
    assert.deepEqual(draft.prompt_order[1], preset.prompt_order[1]);
    assert.throws(() => moveTransferPrompts(draft, selected, 'a', null, 'missing'), /目标分组/);
});

test('保存期间选择其他预设，延迟同步只更新原预设缓存', async () => {
    const { manager, list, preset } = fixture();
    const apiInfo = { presetManager: manager, context: { chatCompletionSettings: { preset_settings_openai: 'Example' } } };
    const changed = structuredClone(preset);
    changed.prompts[0].content = '编辑';
    const saving = syncNativePromptManagerIfActive(apiInfo, 'Example', changed);
    manager.getSelectedPresetName = () => 'example';
    assert.equal(isCurrentActivePreset('Example', apiInfo), false);
    assert.equal(await saving, false);
    assert.deepEqual(list.settings, preset);
    assert.deepEqual(list.presets[0], changed);
});
