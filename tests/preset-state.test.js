import test from 'node:test';
import assert from 'node:assert/strict';
import { promptSnapshot, movePromptRows, withPromptOrder } from '../modules/preset-state.js';
import { getEmbeddedScripts, normalizePresetScripts } from '../src/transfer/features/embedded-regex.js';

const script = { id: 'same', scriptName: '自带', findRegex: 'test', disabled: true };
const order = [...'abcde'].map(identifier => ({ identifier, enabled: identifier !== 'b', extra: identifier }));
const ids = entries => entries.map(item => item.identifier).join('');

test('保存聊天补全编辑时合并分组、收藏及两种正则，不带入连接设置', () => {
    const stored = { prompts: [{ identifier: 'a' }], prompt_order: [{ character_id: 1, order }], extensions: {
        baibaiToolkit: { presetPromptGroups: { prompts: { a: { groupId: 'first' } } } },
        regex_scripts: [script], regexBindings: { bound: [{ id: 'same' }] }, custom: 42,
    } };
    const live = { preset_settings_openai: 'A', prompts: [{ identifier: 'a', name: '新名字' }],
        prompt_order: [{ character_id: 1, order }], connection: 'private',
        extensions: { baibaiToolkit: { presetPromptFavorites: { promptIds: ['a'] } } } };
    const manager = { getCompletionPresetByName: () => stored, getSelectedPresetName: () => 'A', getPresetList: () => ({ settings: live }) };
    const snapshot = promptSnapshot(manager, 'A', () => ({ temperature: 0.7 }));
    assert.equal(snapshot.extensions.baibaiToolkit.presetPromptGroups.prompts.a.groupId, 'first');
    assert.deepEqual(snapshot.extensions.baibaiToolkit.presetPromptFavorites.promptIds, ['a']);
    assert.equal(snapshot.prompts[0].name, '新名字');
    assert.equal(snapshot.temperature, 0.7);
    assert.equal(snapshot.extensions.custom, 42);
    assert.equal(snapshot.connection, undefined);
    assert.deepEqual(snapshot.extensions.regexBindings, stored.extensions.regexBindings);
    assert.deepEqual(snapshot.extensions.regex_scripts, [script]);
    snapshot.prompts[0].name = 'changed';
    assert.equal(live.prompts[0].name, '新名字');
    assert.throws(() => promptSnapshot(manager, 'B'), /加载/);
    live.preset_settings_openai = 'B';
    assert.throws(() => promptSnapshot(manager, 'A'), /加载/);
});

test('组内拖拽仅交换组员原有位置，整组可移到其它条目前后', () => {
    assert.equal(ids(movePromptRows(order, ['a'], ['c'], true, ['a', 'c'])), 'cbade');
    assert.equal(ids(movePromptRows(order, ['a','c'], ['e'], true)), 'bdeac');
    assert.equal(ids(movePromptRows(order, ['d'], ['a','c'], false)), 'dabce');
    assert.throws(() => movePromptRows(order, ['x'], ['d'], false), /顺序/);
    assert.equal(ids(order), 'abcde');
});

test('保存拖动后的顺序保留禁用状态、未知字段、未显示位置和其它角色', () => {
    const preset = { prompt_order: [{ character_id: '1', order }, { character_id: 2, order }], extensions: { regex_scripts: [script] } };
    const next = withPromptOrder(preset, 1, ['b', 'x', 'a']);
    assert.equal(ids(next.prompt_order[0].order), 'bacde');
    assert.deepEqual(next.prompt_order[0].order[0], order[1]);
    assert.equal(ids(next.prompt_order[1].order), 'abcde');
    assert.equal(ids(preset.prompt_order[0].order), 'abcde');
    assert.deepEqual(next.extensions, preset.extensions);
    assert.throws(() => withPromptOrder(preset, 1, ['b', 'b']), /重复/);
});

test('预设自带正则与全局绑定独立，导入兼容旧字段，保留显式空列表', () => {
    const preset = { prompts: [], prompt_order: [], regex_scripts: [script], extensions: { regexBindings: { bound: [{ id: 'same' }] } } };
    normalizePresetScripts(preset);
    assert.deepEqual(preset.extensions.regex_scripts, [script]);
    assert.notEqual(preset.extensions.regex_scripts[0], script);
    const live = { extensions: { regex_scripts: [] } };
    const manager = { getPresetList: () => ({ settings: live }), getSelectedPresetName: () => 'A', getCompletionPresetByName: () => preset };
    assert.deepEqual(getEmbeddedScripts(manager, 'A'), []);
    assert.deepEqual(getEmbeddedScripts(manager, 'B'), [script]);
    preset.extensions.regex_scripts = [];
    normalizePresetScripts(preset);
    assert.deepEqual(preset.extensions.regex_scripts, []);
    const malformed = { regexScripts: [null, { id: 'x' }] };
    normalizePresetScripts(malformed);
    assert.equal(malformed.extensions, undefined);
});
