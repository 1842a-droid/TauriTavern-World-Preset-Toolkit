import { button, element, notify, select } from './ui.js?v=1.7.0';

const pageChoices = [10, 20, 30, 50, 100];
const floorViewKey = 'world-preset-toolkit-floor-view';
const defaultFloorView = { pageSize: 30, previewLength: 140 };
let opening = false;
let activePopup;

function readFloorView() {
    try {
        const value = JSON.parse(localStorage.getItem(floorViewKey)) ?? {};
        return {
            pageSize: pageChoices.includes(value.pageSize) ? value.pageSize : defaultFloorView.pageSize,
            previewLength: Number.isInteger(value.previewLength) && value.previewLength >= 0 && value.previewLength <= 5000
                ? value.previewLength : defaultFloorView.previewLength,
        };
    } catch {
        return { ...defaultFloorView };
    }
}

export function mountFloorMenu(open) {
    const menu = document.getElementById('extensionsMenu');
    if (!menu || document.getElementById('wpt-floor-manager') || document.getElementById('bai_bai_toolkit_floor_directory_button')) return;
    const action = element('div', {
        id: 'wpt-floor-manager', className: 'list-group-item flex-container flexGap5', tabIndex: 0,
    }, element('i', { className: 'fa-solid fa-building extensionsMenuExtensionButton' }), '楼层管理器');
    action.setAttribute('role', 'button');
    const show = () => void open().catch(error => notify(error.message, 'error'));
    action.addEventListener('click', show);
    action.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            action.click();
        }
    });
    menu.append(element('div', { className: 'extension_container' }, action));
}

function previewText(message) {
    return String(message.mes ?? '').replace(/<(think|thinking)\b[^>]*>[\s\S]*?<\/\1>/gi, '').trim();
}

export function excerpt(text, query, limit) {
    if (!limit) return '';
    const characters = Array.from(text);
    if (characters.length <= limit) return text;
    const hit = query ? text.toLowerCase().indexOf(query) : -1;
    const hitCharacter = hit > -1 ? Array.from(text.slice(0, hit)).length : 0;
    const context = Math.min(48, Math.max(0, limit - Array.from(query).length));
    const start = Math.min(characters.length - limit, Math.max(0, hitCharacter - context));
    const end = start + limit;
    return (start ? '…' : '') + characters.slice(start, end).join('') + (end < characters.length ? '…' : '');
}

export function readHideRange(start, end, total) {
    if (![start, end].every(Number.isSafeInteger) || start < 0 || end < start || end >= total) {
        throw new Error('请输入有效的起止楼层（0–' + Math.max(0, total - 1) + '）。');
    }
    return start + '-' + end;
}

export async function openFloorManager() {
    if (opening || activePopup) return;
    const ctx = globalThis.SillyTavern?.getContext?.();
    const chatId = ctx?.getCurrentChatId?.();
    if (!ctx?.chat?.length || chatId == null) {
        notify('当前没有可管理的聊天楼层。', 'info');
        return;
    }
    opening = true;
    try {
        const { Popup, POPUP_TYPE, POPUP_RESULT } = await import('/scripts/popup.js');
        const mobile = window.matchMedia('(max-width: 600px)').matches;
        const view = readFloorView();
        const pageSizeChoice = select(pageChoices.map(size => [String(size), String(size)]), String(view.pageSize));
        const previewLength = element('input', { type: 'number', className: 'text_pole', min: '0', max: '5000', step: '1', value: String(view.previewLength), title: '0 表示隐藏预览' });
        const startFloor = element('input', { type: 'number', className: 'text_pole', min: '0', step: '1', placeholder: '0' });
        const endFloor = element('input', { type: 'number', className: 'text_pole', min: '0', step: '1' });
        const search = element('input', { type: 'search', className: 'text_pole', placeholder: '输入楼层号或关键词…', ariaLabel: '搜索楼层' });
        const heading = element('h3', { textContent: '楼层管理器' });
        const count = element('span', { ariaLive: 'polite' });
        const pageLabel = element('span', { ariaLive: 'polite' });
        const list = element('div', { className: 'wpt-floor-list' });
        const expanded = new Set();
        let filter = 'all';
        let page = 0;
        let busy = false;
        let searchTimer;
        const filters = [
            ['all', '全部'],
            ['bot', '角色'],
            ['user', '用户'],
            ['hidden', '隐藏'],
        ].map(([value, label]) => {
            const control = button(label, () => {
                filter = value;
                render(true);
            });
            control.dataset.filter = value;
            return control;
        });
        const previous = button('上一页', () => render(false, -1));
        const next = button('下一页', () => render(false, 1));
        const clearSearch = button('清空', () => {
            search.value = '';
            render(true);
        });
        const hideRange = button('隐藏区间', () => operate(async () => {
            const live = currentChat();
            const start = startFloor.valueAsNumber;
            const end = endFloor.valueAsNumber;
            const range = readHideRange(start, end, live.chat.length);
            await runCommand(live, '/hide ' + range);
            render();
            notify('已隐藏第 ' + start + ' 到第 ' + end + ' 层');
        }));
        const rangeRow = element('div', { className: 'wpt-controls wpt-floor-settings', hidden: true },
            element('label', {}, '从楼层', startFloor),
            element('label', {}, '到楼层', endFloor), hideRange);
        const viewRow = element('div', { className: 'wpt-controls wpt-floor-settings' },
            element('label', {}, element('span', { textContent: '每页层数' }), pageSizeChoice),
            element('label', {}, element('span', { textContent: '预览字数' }), previewLength));
        const content = element('div', { className: 'wpt-floor-manager' },
            element('div', { className: 'wpt-floor-heading' }, heading, count),
            element('div', { className: 'wpt-controls' }, search, clearSearch),
            element('div', { className: 'wpt-floor-controls' },
                element('div', { className: 'wpt-controls', ariaLabel: '按发言者筛选' }, ...filters),
                element('div', { className: 'wpt-controls' }, previous, pageLabel, next)),
            viewRow, rangeRow, list);

        function saveView() {
            try { localStorage.setItem(floorViewKey, JSON.stringify(view)); } catch { /* preferences remain available for this session */ }
        }
        pageSizeChoice.addEventListener('change', () => {
            view.pageSize = Number(pageSizeChoice.value);
            saveView();
            render(true);
        });
        previewLength.addEventListener('change', () => {
            if (!previewLength.value || !previewLength.checkValidity()) {
                previewLength.value = String(view.previewLength);
                return;
            }
            view.previewLength = previewLength.valueAsNumber;
            saveView();
            render();
        });

        function currentChat() {
            const live = globalThis.SillyTavern?.getContext?.();
            if (!live || live.getCurrentChatId?.() !== chatId || live.chat !== ctx.chat) {
                throw new Error('当前聊天已切换，请重新打开楼层管理器。');
            }
            return live;
        }

        function verifyFloor(index, message) {
            const live = currentChat();
            if (live.chat[index] !== message) throw new Error('楼层已变化，请重新选择。');
            return live;
        }

        async function operate(action) {
            if (busy) return;
            busy = true;
            try { await action(); } finally { busy = false; }
        }

        async function runCommand(live, command) {
            if (typeof live.executeSlashCommandsWithOptions !== 'function') throw new Error('当前 TT 版本未提供聊天命令接口。');
            const result = await live.executeSlashCommandsWithOptions(command, {
                handleExecutionErrors: true, source: 'world-preset-toolkit-floor-manager',
            });
            if (result?.isError || result?.isAborted) throw new Error(result.errorMessage || '楼层操作未完成。');
        }

        async function editFloor(index, message) {
            const original = String(message.mes ?? '');
            const value = await Popup.show.input('编辑第 ' + index + ' 层', '', original, { rows: 10, wide: true });
            if (typeof value !== 'string' || value === original) return;
            const live = verifyFloor(index, message);
            if (message.mes !== original) throw new Error('楼层正文已变更，请重新打开编辑。');
            if (typeof live.saveChat !== 'function') throw new Error('当前 TT 版本未提供聊天保存接口。');
            const swipe = Array.isArray(message.swipes) && Number.isInteger(message.swipe_id) && message.swipe_id in message.swipes;
            const previousSwipe = swipe ? message.swipes[message.swipe_id] : undefined;
            const previousTainted = live.chatMetadata?.tainted;
            message.mes = value;
            if (swipe) message.swipes[message.swipe_id] = value;
            if (live.chatMetadata) live.chatMetadata.tainted = true;
            try {
                await live.saveChat();
            } catch (error) {
                message.mes = original;
                if (swipe) message.swipes[message.swipe_id] = previousSwipe;
                if (live.chatMetadata) live.chatMetadata.tainted = previousTainted;
                throw error;
            }
            verifyFloor(index, message);
            const events = live.eventTypes ?? live.event_types;
            if (events?.MESSAGE_EDITED) await live.eventSource.emit(events.MESSAGE_EDITED, index);
            if (document.querySelector('#chat .mes[mesid="' + index + '"]')) live.updateMessageBlock?.(index, message);
            if (events?.MESSAGE_UPDATED) await live.eventSource.emit(events.MESSAGE_UPDATED, index);
            render();
        }

        async function deleteFromFloor(index, message) {
            const size = verifyFloor(index, message).chat.length;
            const ok = await Popup.show.confirm('删除楼层', '删除第 ' + index + ' 层及之后的 ' + (size - index) + ' 层？此操作无法撤销。');
            if (ok !== POPUP_RESULT.AFFIRMATIVE) return;
            const live = verifyFloor(index, message);
            if (live.chat.length !== size) throw new Error('楼层总数已经改变，请重新确认。');
            await runCommand(live, '/del ' + (size - index));
            expanded.clear();
            render(true);
        }

        function floorRow(live, message, index, query, locate) {
            const speaker = message.name || (message.is_user ? live.name1 : live.name2) || '未知发言者';
            const summary = element('summary', {},
                element('strong', { textContent: '#' + index }),
                element('span', { textContent: speaker + (message.is_system ? ' · 已隐藏' : '') }));
            if (view.previewLength) summary.append(element('span', {
                className: 'wpt-floor-snippet', textContent: excerpt(previewText(message), query, view.previewLength),
            }));
            const details = element('details', { className: 'wpt-floor-row', open: locate || expanded.has(index) }, summary);
            function expand() {
                if (!details.open || details.childElementCount > 1) return;
                const body = element('div', { className: 'wpt-floor-text mes_text' });
                if (typeof live.messageFormatting === 'function') {
                    body.innerHTML = live.messageFormatting(previewText(message), speaker, Boolean(message.is_system), Boolean(message.is_user), index);
                } else body.textContent = previewText(message);
                const actions = element('div', { className: 'wpt-controls wpt-floor-actions' },
                    button('截图', () => operate(async () => {
                        verifyFloor(index, message);
                        const { downloadFloorImage } = await import('./floor-shot.bundle.js');
                        await downloadFloorImage(details, index);
                    })),
                    button(message.is_system ? '显示' : '隐藏', () => operate(async () => {
                        const liveChat = verifyFloor(index, message);
                        await runCommand(liveChat, (message.is_system ? '/unhide ' : '/hide ') + index);
                        render();
                    })),
                    button('删除此楼及之后', () => operate(() => deleteFromFloor(index, message))),
                    button('编辑', () => operate(() => editFloor(index, message))));
                details.append(body, actions);
            }
            details.addEventListener('toggle', () => {
                if (details.open) { expanded.add(index); expand(); }
                else expanded.delete(index);
            });
            expand();
            return details;
        }

        function render(reset = false, pageDelta = 0) {
            const live = currentChat();
            const { pageSize } = view;
            const query = search.value.trim().toLowerCase();
            const numeric = /^\d+$/.test(query) ? Number(query) : -1;
            const located = live.chat[numeric];
            const matches = [];
            for (const [index, message] of live.chat.entries()) {
                if (!message || (located && index === numeric)) continue;
                if (filter === 'hidden' && !message.is_system) continue;
                if (filter === 'user' && !message.is_user) continue;
                if (filter === 'bot' && message.is_user) continue;
                if (!query || String(message.mes ?? '').toLowerCase().includes(query)) matches.push(index);
            }
            if (!mobile) matches.reverse();
            const pages = Math.max(1, Math.ceil(matches.length / pageSize));
            if (reset) page = mobile && !query ? pages - 1 : 0;
            page = Math.max(0, Math.min(page + pageDelta, pages - 1));
            const rows = matches.slice(page * pageSize, (page + 1) * pageSize)
                .map(index => floorRow(live, live.chat[index], index, query, false));
            if (located) rows.unshift(floorRow(live, located, numeric, query, true));
            if (!rows.length) rows.push(element('p', { textContent: query ? '没有匹配的楼层。' : '当前筛选下没有楼层。' }));
            const scrollTop = list.scrollTop;
            list.replaceChildren(...rows);
            list.scrollTop = reset ? (mobile && !query ? list.scrollHeight : 0) : (pageDelta ? 0 : scrollTop);
            count.textContent = query ? '命中 ' + (matches.length + Number(Boolean(located))) + ' 层' : '共 ' + live.chat.length + ' 层';
            pageLabel.textContent = (page + 1) + ' / ' + pages;
            previous.disabled = page === 0;
            next.disabled = page === pages - 1;
            for (const control of filters) control.setAttribute('aria-pressed', String(control.dataset.filter === filter));
            rangeRow.hidden = filter !== 'hidden';
            const maximum = String(Math.max(0, live.chat.length - 1));
            startFloor.max = endFloor.max = maximum;
            endFloor.placeholder = maximum;
        }

        const chatChanged = ctx.eventTypes?.CHAT_CHANGED;
        const closeForChat = () => { if (activePopup === popup) void popup.complete(POPUP_RESULT.CANCELLED); };
        const popup = new Popup(content, POPUP_TYPE.TEXT, '', {
            label: heading, wide: true, leftAlign: true, okButton: '关闭',
            onOpen: () => render(true),
            onClose: () => {
                clearTimeout(searchTimer);
                if (chatChanged) ctx.eventSource.removeListener(chatChanged, closeForChat);
                activePopup = null;
            },
        });
        search.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => { if (activePopup === popup) render(true); }, 100);
        });
        currentChat();
        activePopup = popup;
        if (chatChanged) ctx.eventSource.on(chatChanged, closeForChat);
        render(true);
        await popup.show();
    } finally {
        opening = false;
    }
}
