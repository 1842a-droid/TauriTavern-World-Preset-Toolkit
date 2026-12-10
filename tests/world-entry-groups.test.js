import test from 'node:test';
import assert from 'node:assert/strict';
import { readEntryGroups, prepareWorldGroupMove, groupWorldEntryRows } from '../src/transfer/features/worldbook-entry-grouping.js';

function book(entries, groups) {
    return { entries, extensions: { presetTransfer: { worldbookEntryGrouping: groups }, other: true } };
}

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
