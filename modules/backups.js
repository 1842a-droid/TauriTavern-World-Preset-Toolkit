import { button, element, notify, section, setting, text } from './ui.js';

let connection;

function openDatabase() {
    connection ??= new Promise((resolve, reject) => {
        const request = indexedDB.open('world-preset-toolkit', 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore('backups', { keyPath: 'id' });
            request.result.createObjectStore('library', { keyPath: 'id' });
        };
        request.onsuccess = () => {
            request.result.onversionchange = () => {
                request.result.close();
                connection = null;
            };
            resolve(request.result);
        };
        request.onerror = () => reject(request.error);
    }).catch(error => {
        connection = null;
        throw error;
    });
    return connection;
}

export async function storage(table, ...operations) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const write = operations.some(([method]) => method !== 'getAll');
        const tx = db.transaction(table, write ? 'readwrite' : 'readonly');
        const store = tx.objectStore(table);
        const requests = operations.map(([method, value]) => store[method](value));
        tx.oncomplete = () => resolve(requests.at(-1)?.result);
        tx.onabort = () => reject(tx.error || new Error('本地存储操作已取消'));
    });
}

function newestFirst(a, b) {
    return b.created - a.created;
}

async function capture(name, preset, keep, manual = false) {
    const payload = JSON.stringify(preset);
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('backups', 'readwrite');
        const store = tx.objectStore('backups');
        const scan = store.getAll();
        scan.onsuccess = () => {
            const records = scan.result.sort(newestFirst);
            if (!manual && records.find(item => item.name === name)?.payload === payload) return;
            store.put({ id: crypto.randomUUID(), created: Date.now(), name, payload, note: manual ? '手动备份' : '' });
            if (!Number.isInteger(keep) || keep < 1) return;
            const available = keep - (manual ? 0 : 1);
            for (const record of records.filter(item => !item.note).slice(available)) store.delete(record.id);
        };
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error('预设备份失败'));
    });
}

export function download(data, name) {
    const link = element('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/json' })), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function createBackupTools(getManager, settings) {
    let hooked = false;
    const keep = () => settings.backupCleanup ? settings.backupKeep : Infinity;

    function update() {
        if (hooked || !getManager()) return;
        hooked = true;
        const original = globalThis.fetch;
        globalThis.fetch = function (input, init) {
            const result = original.call(this, input, init);
            if (!settings.autoBackup || init?.method?.toUpperCase() !== 'POST' || typeof init.body !== 'string') return result;
            try {
                const url = new URL(input instanceof Request ? input.url : input, location.href);
                if (url.origin !== location.origin || url.pathname !== '/api/presets/save') return result;
                const { apiId, name, preset } = JSON.parse(init.body);
                if (apiId !== 'openai' || typeof name !== 'string' || !Array.isArray(preset?.prompts)) return result;
                void result.then(async response => {
                    if (!response.ok) return;
                    const saved = await response.clone().json().catch(() => null);
                    await capture(saved?.name || name, preset, keep());
                }, () => {}).catch(error => notify(error.message, 'error'));
            } catch (error) {
                console.warn('[世界书与预设工具箱] 无法读取预设备份', error);
            }
            return result;
        };
    }

    function render(save) {
        const list = element('div', { className: 'wpt-stack' });
        const query = element('input', { type: 'search', className: 'text_pole', placeholder: '按预设名称或备注搜索' });
        query.setAttribute('aria-label', query.placeholder);
        const manual = button('备份当前预设', async () => {
            const manager = getManager();
            const name = manager?.getSelectedPresetName();
            const preset = name && manager.getPresetSettings(name);
            if (!preset || !Array.isArray(preset.prompts)) throw new Error('请先选中一个聊天补全预设');
            await capture(name, preset, keep(), true);
            await refresh();
        });
        let revision = 0;
        async function refresh() {
            const current = ++revision;
            const records = (await storage('backups', ['getAll']))
                .sort(newestFirst)
                .filter(row => `${row.name} ${row.note}`.toLowerCase().includes(query.value.trim().toLowerCase()));
            if (current !== revision) return;
            list.replaceChildren(...records.map(renderRecord));
            if (!records.length) list.append(text('暂无匹配的本机备份'));
        }

        function renderRecord(record) {
            const preview = element('details', { className: 'wpt-section' },
                element('summary', { textContent: `${record.name} · ${new Date(record.created).toLocaleString()}${record.note ? ` · ${record.note}` : ''}` }));
            preview.addEventListener('toggle', () => {
                if (!preview.open || preview.children.length > 1) return;
                const note = element('input', { type: 'text', className: 'text_pole', placeholder: '填写备注可保留此份备份', value: record.note, maxLength: 120 });
                note.setAttribute('aria-label', '备份备注');
                const restoreName = element('input', { type: 'text', className: 'text_pole', value: `${record.name} - 恢复 ${new Date(record.created).toISOString().replace(/[:.]/g, '-').slice(0, 19)}` });
                restoreName.setAttribute('aria-label', '恢复后的预设名称');
                preview.append(element('div', { className: 'wpt-section-body' },
                    element('div', { className: 'wpt-controls' }, note, button('保存备注', async () => {
                        const latest = (await storage('backups', ['getAll'])).find(value => value.id === record.id);
                        if (!latest) throw new Error('这份备份已被清理');
                        await storage('backups', ['put', { ...latest, note: note.value.trim() }]);
                        await refresh();
                    })),
                    element('div', { className: 'wpt-controls' }, restoreName, button('恢复为新预设', async () => {
                        const manager = getManager();
                        const name = restoreName.value.trim();
                        const names = manager?.getPresetList()?.preset_names;
                        if (!manager || !name) throw new Error('请填写新的预设名称');
                        if (Array.isArray(names) ? names.includes(name) : Object.hasOwn(names ?? {}, name)) throw new Error('该预设名称已存在');
                        if (/[<>:"/\\|?*]/.test(name) || name === '.' || name === '..' || /[. ]$/.test(name)) throw new Error('请移除预设名称中的特殊字符');
                        await manager.savePreset(name, JSON.parse(record.payload));
                        notify('已恢复为新预设');
                        await refresh();
                    })),
                    element('div', { className: 'wpt-controls' },
                        button('导出 JSON', () => download(record.payload, `${record.name}.json`)),
                        button('删除备份', async () => {
                            if (!confirm(`删除「${record.name}」的这份备份？`)) return;
                            await storage('backups', ['delete', record.id]);
                            await refresh();
                        })),
                    element('pre', { className: 'wpt-preview', textContent: JSON.stringify(JSON.parse(record.payload), null, 2) })));
            });
            return preview;
        }

        query.addEventListener('input', () => void refresh().catch(error => notify(error.message, 'error')));
        const view = section('预设备份',
            setting(settings, 'autoBackup', '成功保存预设后自动备份', save),
            setting(settings, 'backupCleanup', '自动清理较早的无备注备份', save),
            setting(settings, 'backupKeep', '普通备份保留数量', save),
            text('备份保存在这个设备的酒馆浏览器数据中。手动备份带有备注。'),
            element('div', { className: 'wpt-controls' }, manual, button('刷新备份', refresh)),
            query, list);
        view.open = false;
        view.addEventListener('toggle', () => {
            if (view.open) void refresh().catch(error => list.replaceChildren(text(error.message)));
        });
        return view;
    }
    return { render, update };
}
