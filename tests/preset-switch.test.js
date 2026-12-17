import test from 'node:test';
import assert from 'node:assert/strict';
import { beginPresetSwitch, finishPresetSwitch, isPresetReady, presetWriteIssue, promptSnapshot } from '../modules/preset-state.js';
import { readLibrarySource } from '../modules/prompt-library.js';
import { createBackupTools } from '../modules/backups.js';

function fixture() {
    const presets = ['A', 'B', 'C'].map(identifier => ({
        prompts: [{ identifier }], prompt_order: [{ character_id: 100001, order: [{ identifier }] }],
    }));
    const preset_names = { A: 0, B: 1, C: 2 };
    const settings = { preset_settings_openai: 'B', ...structuredClone(presets[1]) };
    const manager = {
        getPresetList: () => ({ presets, preset_names, settings }),
        getSelectedPresetName: () => settings.preset_settings_openai,
        getCompletionPresetByName: name => presets[preset_names[name]],
    };
    function select(name) {
        settings.preset_settings_openai = name;
        const preset = structuredClone(manager.getCompletionPresetByName(name));
        beginPresetSwitch(manager, { preset, presetName: name });
        return () => {
            if (settings.preset_settings_openai !== name) return;
            for (const field of ['prompts', 'prompt_order']) {
                if (preset[field] !== undefined) settings[field] = preset[field];
            }
            finishPresetSwitch(manager);
        };
    }
    return { manager, presets, settings, select };
}

test('从 B 和 C 切换到只剩元数据的 A 都不沿用旧条目，不写回默认值', () => {
    const { manager, presets, settings, select } = fixture();
    presets[0] = { name: 'A', extensions: {}, custom_models_by_source: {}, additional_parameters_migration_version: 1 };
    const before = structuredClone(presets);
    for (const name of ['B', 'C']) {
        select(name)();
        assert.equal(settings.prompts[0].identifier, name);
        select('A')();
        assert.deepEqual(settings.prompts, []);
        assert.deepEqual(settings.prompt_order, []);
        assert.throws(() => promptSnapshot(manager, 'A'), /缺少/);
        assert.equal(readLibrarySource(manager, 'A').prompts, undefined);
    }
    assert.deepEqual(presets, before);
});

test('A → B → A 快速切换，旧事件不能提前解除保护', () => {
    const { manager, select, presets } = fixture();
    const first = select('A');
    const second = select('B');
    const last = select('A');
    assert.throws(() => promptSnapshot(manager, 'A'), /加载/);
    assert.equal(readLibrarySource(manager, 'A').prompts[0].identifier, 'A');
    assert.match(presetWriteIssue(manager, 'A', presets[1]), /切换/);
    second();
    first();
    assert.equal(isPresetReady(manager, 'A'), false);
    last();
    assert.equal(promptSnapshot(manager, 'A').prompts[0].identifier, 'A');
    assert.equal(presetWriteIssue(manager, 'A', presets[0]), '');
});

test('只缺排序时保留本预设条目，缺字段的写入不能覆盖完整预设', () => {
    const { manager, select, presets, settings } = fixture();
    delete presets[0].prompt_order;
    select('A')();
    assert.deepEqual(settings.prompts, presets[0].prompts);
    assert.deepEqual(settings.prompt_order, []);
    assert.ok(presetWriteIssue(manager, 'B', presets[0]));
    assert.ok(presetWriteIssue(manager, 'B', { prompts: [], prompt_order: [] }));
    assert.equal(presetWriteIssue(manager, 'A', presets[1]), '');
});

test('关闭自动备份后仍在发送前拦截残缺覆盖，其他接口正常发送', async t => {
    const { manager, presets } = fixture();
    const previous = globalThis.location;
    globalThis.location = new URL('https://example.test/');
    t.after(() => {
        if (previous) globalThis.location = previous;
        else delete globalThis.location;
    });
    const send = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
    createBackupTools(() => manager, { autoBackup: false }).update();
    const post = (preset, apiId = 'openai') => fetch('/api/presets/save', {
        method: 'POST', body: JSON.stringify({ apiId, name: 'A', preset }),
    });
    assert.equal((await post({ name: 'A', extensions: {} })).status, 409);
    assert.equal(send.mock.callCount(), 0);
    assert.ok((await post(presets[0])).ok);
    assert.ok((await post({}, 'context')).ok);
    assert.equal(send.mock.callCount(), 2);
});
