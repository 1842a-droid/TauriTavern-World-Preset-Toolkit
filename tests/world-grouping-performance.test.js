import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCharacterLinkedWorldbooks } from '../src/transfer/core/worldbook-api.js';
import { readEntryGroups } from '../src/transfer/features/worldbook-entry-grouping.js';
import {
    destroyWorldbookEntryGroupingUi,
    initWorldbookEntryGroupingUi,
} from '../src/transfer/ui/worldbook-entry-grouping-ui.js';

test('普通分组只读取成员，不扫描或排序整本世界书', () => {
    const entries = {
        0: { uid: 0 }, 2: { uid: 2 },
        get 1() { throw new Error('读取了无关条目'); },
    };
    assert.deepEqual(readEntryGroups({ entries }), []);
    const worldbookEntryGrouping = [{ memberUids: [2, '0', '2'] }];
    const groups = readEntryGroups({ entries, extensions: { presetTransfer: { worldbookEntryGrouping } } });
    assert.deepEqual(groups[0].memberUids, ['2', '0']);
});

function stubGlobal(t, name, value) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, name, original);
        else delete globalThis[name];
    });
}

test('关闭世界书选择框后不会继续加载下一批角色卡', async t => {
    const controller = new AbortController();
    const loaded = [];
    const context = {
        characters: Array.from({ length: 100 }, () => ({ shallow: true })),
        unshallowCharacter(id) {
            loaded.push(id);
            if (id === 2) controller.abort();
        },
    };
    stubGlobal(t, 'window', { SillyTavern: { getContext: () => context } });
    stubGlobal(t, 'localStorage', { getItem: () => null });
    await computeCharacterLinkedWorldbooks({ unshallow: true, unshallowConcurrency: 3, signal: controller.signal });
    assert.deepEqual(loaded, [0, 1, 2]);
});

test('刷新世界书面板时只观察当前列表，重复初始化不会叠加监听', t => {
    const watched = new Set();
    stubGlobal(t, 'MutationObserver', class {
        observe(node, options) {
            this.node = node;
            watched.add(node);
            assert.deepEqual(options, { childList: true });
        }
        disconnect() { watched.delete(this.node); }
    });
    function widget() {
        return {
            0: { addEventListener: t.mock.fn(), removeEventListener: t.mock.fn() },
            length: 1,
            on() { return this; },
            off: t.mock.fn(),
            children() { return { remove() {}, each() {} }; },
            removeClass() {},
            remove() {},
        };
    }
    const first = widget(), second = widget(), selector = widget();
    let current = first;
    const $ = name => name === '#world_popup_entries_list' ? current : selector;
    $.fn = {};
    stubGlobal(t, 'window', { $, SillyTavern: { getContext: () => ({}) } });
    try {
        initWorldbookEntryGroupingUi();
        initWorldbookEntryGroupingUi();
        assert.equal(first[0].addEventListener.mock.callCount(), 1);
        current = second;
        initWorldbookEntryGroupingUi();
        assert.equal(first[0].removeEventListener.mock.callCount(), 1);
        assert.equal(first.off.mock.callCount(), 1);
        assert.deepEqual([...watched], [second[0]]);
    } finally {
        destroyWorldbookEntryGroupingUi();
    }
    assert.equal(watched.size, 0);
    assert.equal(second[0].removeEventListener.mock.callCount(), 1);
});
