import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planGroupTransfer, readGroupData, serializeFavorites, serializeGroups } from '../modules/group-data.js';

const authorPreset = {
    prompts: [{ identifier: 'a', content: '正文 A' }, { identifier: 'b', content: '正文 B' }, { identifier: 'main', system_prompt: true }],
    prompt_order: [{ character_id: 100001, order: [
        { identifier: 'b', enabled: false }, { identifier: 'main', enabled: true }, { identifier: 'a', enabled: true },
    ] }],
    extensions: {
        unrelated: { kept: true },
        baibaiToolkit: {
            presetPromptGroups: {
                groups: [{ id: 'g', name: '作者的分组', order: 0, collapsed: true, enabled: false }],
                prompts: { a: { groupId: 'g' }, b: { groupId: 'g' }, main: { groupId: 'g' } },
            },
            presetPromptFavorites: { promptIds: ['b'], collapsed: true },
        },
    },
};

const destination = {
    prompts: [{ identifier: 'a', content: '目标预设已有正文' }],
    prompt_order: [{ character_id: 100001, order: [{ identifier: 'a', enabled: true }] }],
    extensions: { unrelated: true },
};

test('reads exporter group and favorite fields without the original plugin active', () => {
    const groups = readGroupData(authorPreset.extensions);
    assert.deepEqual(serializeGroups(groups), authorPreset.extensions.baibaiToolkit.presetPromptGroups);
    assert.deepEqual(serializeFavorites(groups), authorPreset.extensions.baibaiToolkit.presetPromptFavorites);
    const legacy = readGroupData({ worldPresetToolkit: { promptMetadata: { groups: [{ id: 'g', name: '旧分组' }], members: { a: 'g' }, favorites: ['a'] } } });
    assert.equal(legacy.members.get('a'), 'g');
    assert.deepEqual(legacy.favorites, ['a']);
});

test('copies the whole group with order, enabled state and favorites; handles duplicate IDs', () => {
    const plan = planGroupTransfer(authorPreset, destination, 'g', false, () => 'a-copy');
    assert.deepEqual(plan.source, authorPreset);
    assert.equal(plan.count, 2);
    assert.equal(plan.skipped, 1);
    assert.equal(plan.target.extensions.unrelated, true);
    assert.deepEqual(plan.target.prompt_order[0].order, [
        { identifier: 'a', enabled: true }, { identifier: 'b', enabled: false }, { identifier: 'a-copy', enabled: true },
    ]);
    const copied = readGroupData(plan.target.extensions);
    assert.equal(copied.members.get('a-copy'), 'g');
    assert.equal(copied.groups[0].enabled, false);
    assert.deepEqual(copied.favorites, ['b']);
    assert.equal(destination.prompts.length, 1);
});

test('moves only transferable entries and keeps built-ins and unrelated extension data', () => {
    const plan = planGroupTransfer(authorPreset, destination, 'g', true, () => 'a-copy');
    assert.equal(authorPreset.prompts.length, 3);
    assert.deepEqual(plan.source.prompt_order[0].order, [{ identifier: 'main', enabled: true }]);
    assert.equal(plan.source.prompts[0].identifier, 'main');
    assert.equal(readGroupData(plan.source.extensions).members.get('main'), 'g');
    assert.equal(plan.source.extensions.unrelated.kept, true);
});

test('keeps independently created target groups and resolves name and identifier collisions', () => {
    const existing = { ...structuredClone(destination), extensions: structuredClone(authorPreset.extensions) };
    let sequence = 0;
    const plan = planGroupTransfer(authorPreset, existing, 'g', false, () => `new-${++sequence}`);
    const saved = readGroupData(plan.target.extensions);
    assert.deepEqual(saved.groups.map(group => group.name), ['作者的分组', '作者的分组（2）']);
    assert.equal(saved.members.get('a'), 'g');
    assert.equal(saved.members.get('new-1'), 'new-2');
});
