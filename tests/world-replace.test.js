import test from 'node:test';
import assert from 'node:assert/strict';
import { planWorldReplacement, sameWorldReplacement } from '../modules/world-replace.js';

const entries = {
    0: { uid: 0, content: '[Ab] [ab]', comment: '[ab]', key: ['[ab]'] },
    42: { uid: 42, content: 'other', comment: '[Ab]' },
};

test('整本世界书按条目和出现次数分别统计，查找词和替换词作为普通文本处理', () => {
    const result = planWorldReplacement(entries, '[ab]', '$&', false, true);
    assert.equal(result.matches, 4);
    assert.equal(result.matchedEntries, 2);
    assert.deepEqual(result.edits.map(edit => edit.after), ['$& $&', '$&', '$&']);
    assert.equal(entries[0].content, '[Ab] [ab]');
});

test('支持区分大小写、仅查正文和空替换', () => {
    const result = planWorldReplacement(entries, '[Ab]', '', true, false);
    assert.deepEqual(result, { matches: 1, matchedEntries: 1, edits: [
        { id: '0', key: 'content', before: '[Ab] [ab]', after: ' [ab]' },
    ] });
});

test('空搜索不匹配，相同替换不产生写入', () => {
    assert.equal(planWorldReplacement(entries, '', 'x', false, true).matches, 0);
    assert.deepEqual(planWorldReplacement(entries, '[Ab]', '[Ab]', true, false).edits, []);
});

test('确认前后重新读取世界书，允许数据副本和无关修改，识别命中字段被改动', () => {
    const plan = book => planWorldReplacement(book, '[ab]', 'X', false, true);
    const next = structuredClone(entries);
    next[42].order = 99;
    assert.ok(sameWorldReplacement(plan(entries), plan(next)));
    next[0].content += 'new text';
    assert.equal(sameWorldReplacement(plan(entries), plan(next)), false);
});
