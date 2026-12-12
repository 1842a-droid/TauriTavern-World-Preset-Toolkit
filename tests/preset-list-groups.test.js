import test from 'node:test';
import assert from 'node:assert/strict';
import {
    assignPresetsToGroup,
    deletePresetListGroupInState,
    renamePresetListGroupInState,
} from '../src/transfer/core/preset-list-group-state.js';
import { renderPresetGroupedListParts } from '../src/transfer/preset/batch-list-render.js';

test('管理预设可移组、改名和解散，并保留未显示的预设与成员顺序', () => {
    const original = { groups: { A: ['one', 'two'], Other: ['unavailable'] }, order: ['g:A', 'g:Other'] };
    const moved = assignPresetsToGroup(original, { presetNames: ['two', 'three'], groupName: 'B' });
    const renamed = renamePresetListGroupInState(moved, 'B', '__proto__');
    assert.deepEqual(renamed.groups.A, ['one']);
    assert.deepEqual(renamed.groups.Other, ['unavailable']);
    assert.deepEqual(renamed.groups.__proto__, ['two', 'three']);
    const html = renderPresetGroupedListParts({ presetNames: ['one', 'two', 'three'], groupState: renamed }).join('');
    assert.match(html, /data-pt-sub="__proto__"/);
    assert.ok(html.indexOf('data-pt-name="two"') < html.indexOf('data-pt-name="three"'));
    const dissolved = deletePresetListGroupInState(renamed, '__proto__');
    assert.equal(Object.hasOwn(dissolved.groups, '__proto__'), false);
    assert.deepEqual(dissolved.order.slice(-2), ['p:two', 'p:three']);
});
