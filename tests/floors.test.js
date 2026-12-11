import test from 'node:test';
import assert from 'node:assert/strict';
import { excerpt, readHideRange } from '../modules/floors.js';

test('预览限制正文字符数且保留搜索命中词和完整表情', () => {
    assert.equal(excerpt('甲🙂乙丙', '', 2), '甲🙂…');
    assert.equal(excerpt('甲🙂乙丙', '乙', 2), '…🙂乙…');
    assert.equal(excerpt('甲乙', '', 0), '');
});

test('隐藏区间包含首尾，允许第 0 层，拦截反向或超出楼层范围的输入', () => {
    assert.equal(readHideRange(0, 9, 10), '0-9');
    assert.equal(readHideRange(0, 0, 1), '0-0');
    assert.throws(() => readHideRange(3, 2, 10));
    assert.throws(() => readHideRange(0, 10, 10));
    assert.throws(() => readHideRange(NaN, 5, 10));
});
