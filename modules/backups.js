import { button, element, notify, section, setting, text } from './ui.js?v=1.7.1';
import { presetWriteIssue } from './preset-state.js?v=1.7.1';

let connection;

function openDatabase() {
    connection ??= new Promise((resolve, reject) => {
        const request = indexedDB.open('world-preset-toolkit', 2);
        request.onupgradeneeded = ({ oldVersion }) => {
            if (oldVersion < 1) {
                request.result.createObjectStore('backups', { keyPath: 'id' });
                request.result.createObjectStore('library', { keyPath: 'id' });
            }
            // IndexedDB builds these from existing records without rewriting payloads.
            if (oldVersion < 2) {
                const backups = request.transaction.objectStore('backups');
                backups.createIndex('byPreset', ['name', 'created']);
                backups.createIndex('summary', ['note', 'created', 'name']);
            }
        };
        request.onblocked = () => notify('请刷新其他打开的酒馆页面，以完成备份索引升级。', 'warning');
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
        const write = operations.some(([method]) => method !== 'getAll' && method !== 'get');
        const tx = db.transaction(table, write ? 'readwrite' : 'readonly');
        const store = tx.objectStore(table);
        const requests = operations.map(([method, value]) => store[method](value));
        tx.oncomplete = () => resolve(requests.at(-1)?.result);
        tx.onabort = () => reject(tx.error || new Error('本地存储操作已取消'));
    });
}

async function backupSummaries() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('backups');
        const records = [];
        const scan = tx.objectStore('backups').index('summary').openKeyCursor();
        scan.onsuccess = () => {
            const cursor = scan.result;
            if (!cursor) return;
            const [note, created, name] = cursor.key;
            records.push({ id: cursor.primaryKey, note, created, name });
            cursor.continue();
        };
        tx.oncomplete = () => resolve(records.sort((a, b) => b.created - a.created));
        tx.onabort = () => reject(tx.error || new Error('读取备份列表失败'));
    });
}

async function saveNote(id, note) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('backups', 'readwrite');
        const store = tx.objectStore('backups');
        const read = store.get(id);
        read.onsuccess = () => {
            if (read.result) store.put({ ...read.result, note });
        };
        tx.oncomplete = () => read.result ? resolve() : reject(new Error('这份备份已被清理'));
        tx.onabort = () => reject(tx.error || new Error('保存备注失败'));
    });
}

// A compound key with a numeric timestamp sorts before an array in the same slot.
const rangeFor = value => IDBKeyRange.bound([value], [value, []]);

async function capture(name, preset, keep, manual = false) {
    const payload = JSON.stringify(preset);
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('backups', 'readwrite');
        const store = tx.objectStore('backups');
        function insert() {
            const id = crypto.randomUUID();
            store.add({ id, created: Date.now(), name, payload, note: manual ? '手动备份' : '' });
            if (!Number.isInteger(keep) || keep < 1) return;
            const index = store.index('summary');
            const ordinary = rangeFor('');
            const count = index.count(ordinary);
            count.onsuccess = () => {
                let excess = count.result - keep;
                if (excess <= 0) return;
                const oldest = index.openKeyCursor(ordinary);
                oldest.onsuccess = () => {
                    const cursor = oldest.result;
                    if (!cursor) return;
                    // Never prune the new snapshot, even for a tie or a clock adjustment.
                    if (cursor.primaryKey === id) return cursor.continue();
                    store.delete(cursor.primaryKey);
                    if (--excess > 0) cursor.continue();
                };
            };
        }
        if (manual) insert();
        else {
            const latest = store.index('byPreset').openCursor(rangeFor(name), 'prev');
            latest.onsuccess = () => {
                if (latest.result?.value.payload !== payload) insert();
            };
        }
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error('预设备份失败'));
    });
}

export function download(data, name) {
    const link = element('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/json' })), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function createBackupTools(getManager, settings, snapshot) {
    let hooked = false;
    const keep = () => settings.backupCleanup ? settings.backupKeep : Infinity;

    function update() {
        if (hooked || !getManager()) return;
        hooked = true;
        const original = globalThis.fetch;
        globalThis.fetch = function (input, init) {
            const send = () => original.call(this, input, init);
            if (init?.method?.toUpperCase() !== 'POST' || typeof init.body !== 'string') return send();
            let data;
            try {
                const url = new URL(input instanceof Request ? input.url : input, location.href);
                if (url.origin !== location.origin || url.pathname !== '/api/presets/save') return send();
                data = JSON.parse(init.body);
            } catch {
                return send();
            }
            if (data?.apiId !== 'openai' || typeof data.name !== 'string') return send();
            const { name, preset } = data;
            // Both TT's native save button and PresetManager use this endpoint.
            // Reject truncated overwrites before dispatch, even with backup off.
            const issue = presetWriteIssue(getManager(), name, preset);
            if (issue) {
                notify(issue, 'warning');
                return Promise.resolve(new Response(issue, { status: 409 }));
            }
            const result = send();
            if (settings.autoBackup && Array.isArray(preset?.prompts)) {
                void result.then(async response => {
                    if (!response.ok) return;
                    const saved = await response.clone().json().catch(() => null);
                    await capture(saved?.name || name, preset, keep());
                }, () => {}).catch(error => notify(error.message, 'error'));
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
            const preset = name && snapshot(name);
            if (!preset || !Array.isArray(preset.prompts)) throw new Error('请先选中一个聊天补全预设');
            await capture(name, preset, keep(), true);
            await refresh();
        });
        const count = element('span', { className: 'wpt-hint', ariaLive: 'polite' });
        const batch = 25;
        const more = button('显示更多', () => display(true));
        more.hidden = true;
        let revision = 0;
        let summaries = [];
        let shown = 0;
        function display(append = false) {
            const term = query.value.trim().toLowerCase();
            const matches = term ? summaries.filter(row => `${row.name} ${row.note}`.toLowerCase().includes(term)) : summaries;
            if (!append) {
                shown = 0;
                list.replaceChildren();
            }
            const chunk = matches.slice(shown, shown + batch);
            list.append(...chunk.map(renderRecord));
            shown += chunk.length;
            more.hidden = shown >= matches.length;
            count.textContent = matches.length ? `已显示 ${shown} / ${matches.length} 份备份` : '暂无匹配的本机备份';
        }

        async function refresh() {
            const current = ++revision;
            const records = await backupSummaries();
            if (current !== revision) return;
            summaries = records;
            display();
        }

        function renderRecord(record) {
            async function readPayload() {
                const entry = await storage('backups', ['get', record.id]);
                if (!entry) throw new Error('这份备份已被清理');
                return entry.payload;
            }
            const preview = element('details', { className: 'wpt-section' },
                element('summary', { textContent: `${record.name} · ${new Date(record.created).toLocaleString()}${record.note ? ` · ${record.note}` : ''}` }));
            preview.addEventListener('toggle', () => {
                if (!preview.open) {
                    const json = preview.querySelector('details');
                    if (json) json.open = false;
                    return;
                }
                if (preview.children.length > 1) return;
                const note = element('input', { type: 'text', className: 'text_pole', placeholder: '填写备注可保留此份备份', value: record.note, maxLength: 120 });
                note.setAttribute('aria-label', '备份备注');
                const restoreName = element('input', { type: 'text', className: 'text_pole', value: `${record.name} - 恢复 ${new Date(record.created).toISOString().replace(/[:.]/g, '-').slice(0, 19)}` });
                restoreName.setAttribute('aria-label', '恢复后的预设名称');
                const json = element('details', {}, element('summary', { textContent: '查看 JSON' }));
                json.addEventListener('toggle', async () => {
                    json.querySelector('pre')?.remove();
                    if (!json.open) return;
                    try {
                        const payload = await readPayload();
                        if (json.open && json.isConnected && !json.querySelector('pre')) {
                            json.append(element('pre', { className: 'wpt-preview', textContent: JSON.stringify(JSON.parse(payload), null, 2) }));
                        }
                    } catch (error) {
                        json.open = false;
                        notify(error.message, 'error');
                    }
                });
                preview.append(element('div', { className: 'wpt-section-body' },
                    element('div', { className: 'wpt-controls' }, note, button('保存备注', async () => {
                        await saveNote(record.id, note.value.trim());
                        await refresh();
                    })),
                    element('div', { className: 'wpt-controls' }, restoreName, button('恢复为新预设', async () => {
                        const manager = getManager();
                        const name = restoreName.value.trim();
                        if (!manager || !name) throw new Error('请填写新的预设名称');
                        const payload = await readPayload();
                        const names = manager.getPresetList()?.preset_names;
                        if (Array.isArray(names) ? names.includes(name) : Object.hasOwn(names ?? {}, name)) throw new Error('该预设名称已存在');
                        if (/[<>:"/\\|?*]/.test(name) || name === '.' || name === '..' || /[. ]$/.test(name)) throw new Error('请移除预设名称中的特殊字符');
                        await manager.savePreset(name, JSON.parse(payload));
                        notify('已恢复为新预设');
                        await refresh();
                    })),
                    element('div', { className: 'wpt-controls' },
                        button('导出 JSON', async () => download(await readPayload(), `${record.name}.json`)),
                        button('删除备份', async () => {
                            if (!confirm(`删除「${record.name}」的这份备份？`)) return;
                            await storage('backups', ['delete', record.id]);
                            await refresh();
                        })),
                    json));
            });
            return preview;
        }

        query.addEventListener('input', () => display());
        const view = section('预设备份',
            setting(settings, 'autoBackup', '成功保存预设后自动备份', save),
            setting(settings, 'backupCleanup', '自动清理较早的无备注备份', save),
            setting(settings, 'backupKeep', '普通备份保留数量', save),
            text('备份保存在这个设备的酒馆浏览器数据中。手动备份带有备注。'),
            element('div', { className: 'wpt-controls' }, manual, button('刷新备份', refresh)),
            query, count, list, more);
        view.open = false;
        view.addEventListener('toggle', () => {
            if (view.open) void refresh().catch(error => list.replaceChildren(text(error.message)));
        });
        return view;
    }
    return { render, update };
}
