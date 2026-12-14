import test from 'node:test';
import assert from 'node:assert/strict';
import { readEntryGroups, prepareWorldGroupMove, groupWorldEntryRows, assignWorldEntryToGroup, prioritizeWorldEntries } from '../src/transfer/features/worldbook-entry-grouping.js';
import { worldDragChanges, worldPageOrder } from '../src/transfer/ui/worldbook-entry-order.js';
import { worldDefaults } from '../modules/world.js';

test('分组优先默认开，开启条目优先独立生效，分组按首个匹配成员出现', () => {
    const groups = [{ memberUids: ['3', '6'] }, { memberUids: ['2', '4'] }];
    const disabled = new Set(['1', '2', '4', '3']);
    const native = Object.freeze(['1', '2', '3', '4', '5', '6']);
    const ordered = (worldGroupsFirst, worldEnabledFirst) =>
        prioritizeWorldEntries(native, groups, disabled, { worldGroupsFirst, worldEnabledFirst });
    assert.deepEqual(prioritizeWorldEntries(native, groups, disabled, worldDefaults), ['2', '4', '3', '6', '1', '5']);
    assert.deepEqual(ordered(true, true), ['6', '3', '2', '4', '5', '1']);
    assert.deepEqual(ordered(false, true), ['5', '6', '3', '1', '2', '4']);
    assert.deepEqual(ordered(false, false), ['1', '2', '4', '3', '6', '5']);
});

test('标题、深度及自定义排序在同一状态内保持原序，反向时仍然开启在前', () => {
    const disabled = new Set(['0', '3']);
    const settings = { worldEnabledFirst: true };
    for (const native of [['0', '1', '3', '2'], ['2', '3', '1', '0'], ['3', '0', '2', '1']]) {
        assert.deepEqual(prioritizeWorldEntries(native, [], disabled, settings),
            native.filter(id => !disabled.has(id)).concat(native.filter(id => disabled.has(id))));
    }
});

test('切换优先级时从原生分页顺序恢复，不沿用上一次的显示顺序', () => {
    const pager = { data: () => ({ currentPageData: [{ uid: 0 }, { uid: 1 }, { uid: 2 }] }) };
    const rows = new Map(['1', '2', '0'].map(uid => [uid, { classList: { contains: () => uid === '0' } }]));
    assert.deepEqual(worldPageOrder(pager, 'test', [], { worldEnabledFirst: true }, rows), ['1', '2', '0']);
    assert.deepEqual(worldPageOrder(pager, 'test', [], { worldEnabledFirst: false }, rows), ['0', '1', '2']);
});

test('拖拽仅交换同一排序区的原始位置，其他页与其他状态的编号保留', () => {
    const entries = [2, 5, 9, 18].map((displayIndex, uid) => Object.freeze({ uid, displayIndex }));
    assert.deepEqual(worldDragChanges(entries, ['3', '0']), [
        { entry: entries[3], index: 2 }, { entry: entries[0], index: 18 },
    ]);
    assert.deepEqual(worldDragChanges(entries, ['0', '3']), []);
    assert.deepEqual(worldDragChanges(entries, ['2', 'missing']), []);
});

function book(entries, groups) {
    return { entries, extensions: { presetTransfer: { worldbookEntryGrouping: groups }, other: true } };
}

test('单条可在组间移动和移出，原组和其他成员保留', () => {
    const groups = [{ id: 'a', memberUids: ['1'] }, { id: 'b', memberUids: ['2'] }];
    const moved = assignWorldEntryToGroup(groups, '1', 'b');
    assert.deepEqual(moved.map(group => group.memberUids), [[], ['2', '1']]);
    assert.deepEqual(assignWorldEntryToGroup(moved, '1', null).map(group => group.memberUids), [[], ['2']]);
    assert.deepEqual(groups[0].memberUids, ['1']);
    assert.throws(() => assignWorldEntryToGroup(groups, '1', 'missing'), /目标分组/);
});

test('分组连续显示，并保持当前页面在每组内部的排序', () => {
    const a = { id: 'a', memberUids: ['1', '3', '8'] };
    const b = { id: 'b', memberUids: ['2', '4'] };
    const empty = { id: 'empty', memberUids: [] };
    const offPage = { id: 'off-page', memberUids: ['6'] };
    assert.deepEqual(groupWorldEntryRows(['3', '2', '7', '1', '4'], [a, b, empty, offPage]), [
        { group: a, orderedMembers: ['3', '1'] },
        { group: b, orderedMembers: ['2', '4'] },
        { group: empty, orderedMembers: [] },
    ]);
});

test('导入旧分组后，新增或移走端点不会改变其他成员', () => {
    const data = book({ 0: { uid: 0 }, 1: { uid: 1 }, 2: { uid: 2 } },
        [{ id: 'a', name: '故事', startUid: '0', endUid: '2' }]);
    const [original] = readEntryGroups(data);
    assert.deepEqual(original.memberUids, ['0', '1', '2']);
    data.extensions.presetTransfer.worldbookEntryGrouping = [original];
    data.entries[5] = { uid: 5, displayIndex: 1 };
    delete data.entries[0];
    const [remaining] = readEntryGroups(data);
    assert.equal(remaining.name, '故事');
    assert.deepEqual(remaining.memberUids, ['1', '2']);
    delete data.entries[1];
    delete data.entries[2];
    assert.deepEqual(readEntryGroups(data)[0].memberUids, []);
});

test('移动整组时分配目标 UID，保留顺序和状态，避开重名及同内容条目', () => {
    const source = book({ 0: { uid: 0, content: '文本', disable: true }, 2: { uid: 2, content: '文本' }, 3: { uid: 3 } },
        [{ id: 'a', name: '故事', memberUids: ['2', '0'] }]);
    const target = book({ 0: { uid: 0, content: '文本', displayIndex: 10 } },
        [{ id: 'b', name: '故事', memberUids: ['0'] }]);
    assert.equal(prepareWorldGroupMove(source, target, 'a'), 2);
    assert.deepEqual(Object.keys(source.entries), ['3']);
    assert.equal(readEntryGroups(source).length, 0);
    assert.deepEqual(readEntryGroups(target).map(group => [group.name, group.memberUids]),
        [['故事', ['0']], ['故事（2）', ['1', '2']]]);
    assert.equal(target.entries[1].displayIndex, 11);
    assert.equal(target.entries[2].disable, true);
    assert.equal(target.extensions.other, true);
});
