import { ensureViewportCssVars, getJQuery, getSillyTavernContext } from '../core/utils.js';
import { notify } from '../core/notify.js';
import {
  addWorldbookEntryGrouping,
  getAllWorldbookEntryGroupings,
  groupWorldEntryRows,
  moveWorldbookEntryToGroup,
  moveWorldbookEntryGrouping,
  readEntryGroups,
  removeWorldbookEntryGrouping,
  toggleWorldbookEntryGroup,
  updateWorldbookEntryGrouping,
} from '../features/worldbook-entry-grouping.js';
import { CommonStyles } from '../styles/common-styles.js';
import { getWorldInfoModule } from '../core/worldbook-api.js';
import { mountWorldbookDialogSelect } from '../core/worldbook-grouping.js';
import { element, select } from '../../../modules/ui.js';
import { mountWorldDragOrder, sortSettings, watchWorldPages, worldPageOrder } from './worldbook-entry-order.js';

const tempMarks = { start: null, end: null };

let enabled = false;
let groupingEnabled = true;
let observedList = null;
let observedSelector = null;
let listObserver = null;
let applyGroupingTimer = null;
let applyGroupingQueued = false;
let isApplyingGrouping = false;
let applyAgain = false;
let lastAppliedSignature = null;
let lastAppliedListNode = null;
let lastAppliedRows = null;

const groupExpandStates = new Map();

function getCurrentWorldbookName() {
  const select = document.getElementById('world_editor_select');
  if (!select?.value.trim()) return null;
  return select.selectedOptions[0]?.textContent.trim() || null;
}

function findListContainer() {
  const $ = getJQuery();
  return $('#world_popup_entries_list');
}

function findPanelContainer() {
  const $ = getJQuery();
  const $list = findListContainer();
  const $panel = $list.closest('#world_popup');
  if ($panel.length) return $panel;
  return $('body');
}

function applyThemeVarsToContainer($container) {
  if (!$container?.length || $container.hasClass('pt-entry-grouping-root')) return;
  $container.addClass('pt-entry-grouping-root');
  const el = $container[0];
  // Use dynamic references to SillyTavern theme variables so injected grouping
  // follows theme changes immediately without requiring a re-render.
  // We intentionally omit per-variable fallbacks here: if a SmartTheme var is missing,
  // the CSS that consumes --pt-* already provides its own fallback values.
  el.style.setProperty('--pt-section-bg', 'var(--SmartThemeBlurTintColor)');
  el.style.setProperty('--pt-border', 'var(--SmartThemeBorderColor)');
  el.style.setProperty('--pt-text', 'var(--SmartThemeBodyColor)');
  el.style.setProperty('--pt-tip', 'var(--SmartThemeQuoteColor)');
}

function resetTempMarks() {
  tempMarks.start = null;
  tempMarks.end = null;
}

function getUidFromWorldEntryEl(el) {
  const $ = getJQuery();
  const $el = $(el);
  const dataUid = $el.data('uid');
  if (dataUid != null && String(dataUid).trim()) return String(dataUid).trim();
  const attrUid = $el.attr('uid');
  if (attrUid != null && String(attrUid).trim()) return String(attrUid).trim();
  const dataAttrUid = $el.attr('data-uid');
  if (dataAttrUid != null && String(dataAttrUid).trim()) return String(dataAttrUid).trim();
  return '';
}

function getEntryRows(list) {
  const rows = new Map();
  // TT renders rows directly under the list. Never walk their editor controls.
  for (const row of list?.children ?? []) {
    if (!row.classList.contains('world_entry')) continue;
    const uid = getUidFromWorldEntryEl(row);
    if (uid && !rows.has(uid)) rows.set(uid, row);
  }
  return rows;
}

function computeSignature(worldbookName, orderedUids, groupings) {
  const listKey = orderedUids.join('\u001f');
  const groupingKey = (Array.isArray(groupings) ? groupings : [])
    .map((g) => [
      g?.id ?? '',
      g?.name ?? '',
      g?.startUid ?? '',
      g?.endUid ?? '',
      g.memberUids.join(','),
      g?.mode ?? '',
      g?.unresolved ? '1' : '0',
      typeof g?.legacyStartIndex === 'number' ? String(g.legacyStartIndex) : '',
      typeof g?.legacyEndIndex === 'number' ? String(g.legacyEndIndex) : '',
    ].join('\u001e'))
    .join('\u001d');

  return `${worldbookName}\u001c${listKey}\u001c${groupingKey}`;
}

function cleanupGroupingUi($list) {
  if (!$list?.length) return;
  $list.children('.pt-wi-entry-group-header').remove();
  $list.children('.world_entry[data-pt-wi-group]').each(function () {
    this.style.removeProperty('display');
    this.removeAttribute('data-pt-wi-group');
  });
}

function syncGroupSwitch(button, grouping) {
  const { enabledCount, memberUids } = grouping;
  const allEnabled = memberUids.length > 0 && enabledCount === memberUids.length;
  const label = allEnabled ? '整组关闭' : '整组开启';
  button.attr({
    title: label,
    'aria-label': label,
    'aria-pressed': enabledCount > 0 && !allEnabled ? 'mixed' : String(allEnabled),
  });
  button.find('i').toggleClass('fa-toggle-on', allEnabled).toggleClass('fa-toggle-off', !allEnabled);
}

function updateEntrySwitch(row, active) {
  row.classList.toggle('disabledWIEntry', !active);
  const control = row.querySelector('[name="entryKillSwitch"]');
  control?.classList.toggle('fa-toggle-on', active);
  control?.classList.toggle('fa-toggle-off', !active);
}

function getLiveEditorDocument(worldbookName, row, cache) {
  const control = row?.querySelector('[name="entryKillSwitch"]');
  if (!row?.isConnected || getCurrentWorldbookName() !== worldbookName) throw new Error('当前世界书已切换');
  if (!control || !(cache instanceof Map)) return null;
  const $ = getJQuery();
  const uid = getUidFromWorldEntryEl(row);
  const pageEntry = $('#world_info_pagination').data('pagination')?.currentPageData?.find(entry => String(entry.uid) === uid);
  const cached = Map.prototype.get.call(cache, worldbookName);
  if (pageEntry && cached?.entries[uid] === pageEntry) return cached;
  // An untouched editor owns a separate document. A reversible native toggle
  // stages that document in the cache before the immediate batch save.
  const $control = $(control);
  $control.triggerHandler('click');
  $control.triggerHandler('click');
  const live = Map.prototype.get.call(cache, worldbookName);
  return !pageEntry || live?.entries[uid] === pageEntry ? live : null;
}

function buildGroupedUidsSetFromDom($list) {
  const grouped = new Set();
  if (!$list?.length) return grouped;
  $list.children('.world_entry[data-pt-wi-group]').each(function () {
    const uid = getUidFromWorldEntryEl(this);
    if (uid) grouped.add(uid);
  });
  return grouped;
}

function queueApplyGrouping() {
  if (!enabled) return;
  clearTimeout(applyGroupingTimer);
  applyGroupingTimer = null;
  if (applyGroupingQueued) return;
  applyGroupingQueued = true;

  Promise.resolve().then(() => {
    applyGroupingQueued = false;
    void applyGroupingToList();
  });
}

async function applyGroupingToList() {
  if (!enabled) return;
  if (isApplyingGrouping) {
    applyAgain = true;
    return;
  }

  const $ = getJQuery();
  const $list = findListContainer();
  if (!$list.length || $list.children('.ui-sortable-placeholder, .wpt-drag-source').length) return;

  const worldbookName = getCurrentWorldbookName();
  if (!worldbookName) {
    cleanupGroupingUi($list);
    listObserver?.takeRecords();
    lastAppliedRows = null;
    lastAppliedSignature = null;
    return;
  }

  let uidToEl = getEntryRows($list[0]);
  const orderedUids = [...uidToEl.keys()];
  isApplyingGrouping = true;
  try {
    if (groupingEnabled) applyThemeVarsToContainer($list);

    const searching = document.getElementById('world_info_search')?.value.trim();
    const useGroups = groupingEnabled;
    const groupings = useGroups ? await getAllWorldbookEntryGroupings(worldbookName, searching ? [] : orderedUids) : [];
    if (useGroups) uidToEl = getEntryRows($list[0]);
    if (!enabled || useGroups !== groupingEnabled || !$list[0].isConnected ||
        worldbookName !== getCurrentWorldbookName() || orderedUids.join(',') !== [...uidToEl.keys()].join(',')) {
      queueApplyGrouping();
      return;
    }
    const settings = sortSettings();
    const $pager = $('#world_info_pagination');
    const sorted = worldPageOrder($pager, worldbookName, groupings, settings, uidToEl);
    if (!sorted) return;
    if ($('#world_info_sort_order option:checked').data('rule') === 'custom') {
      mountWorldDragOrder($list, $pager, worldbookName, getUidFromWorldEntryEl, getLiveEditorDocument, queueApplyGrouping);
    }
    const signature = JSON.stringify([useGroups, settings, computeSignature(worldbookName, sorted, groupings)]);
    const visibleGroups = groupWorldEntryRows(sorted, groupings);
    const headers = $list.children('.pt-wi-entry-group-header');
    if (signature === lastAppliedSignature && lastAppliedListNode === $list[0] &&
        headers.length === visibleGroups.length && sorted.every((uid, i) => uid === orderedUids[i] && lastAppliedRows.get(uid) === uidToEl.get(uid))) {
      const groupsById = new Map(groupings.map(group => [String(group.id), group]));
      headers.each(function () {
        const group = groupsById.get(this.dataset.ptWiGroup);
        if (group) syncGroupSwitch($(this).find('.pt-entry-group-toggle-all-btn'), group);
      });
      return;
    }
    cleanupGroupingUi($list);

    let anchor = uidToEl.get(orderedUids[0]);
    for (const uid of sorted) {
      const row = uidToEl.get(uid);
      if (row === anchor) anchor = anchor.nextElementSibling;
      else if ($list[0].moveBefore) $list[0].moveBefore(row, anchor);
      else $list[0].insertBefore(row, anchor);
    }
    const memberCountOnPage = visibleGroups.reduce((count, block) => count + block.orderedMembers.length, 0);
    const firstLoose = settings.worldGroupsFirst && uidToEl.get(sorted[memberCountOnPage]);

    for (const { group: grouping, orderedMembers } of visibleGroups) {
      const groupId = grouping.id;
      const memberCount = grouping.memberUids.length;
      const firstEl = uidToEl.get(orderedMembers[0]);

      const stateKey = `${worldbookName}::${groupId}`;
      const shouldExpand = groupExpandStates.get(stateKey) === true;

      const $header = $(`
        <div class="pt-entry-group-header pt-wi-entry-group-header${shouldExpand ? ' is-expanded' : ''}">
          <span class="pt-entry-group-toggle" aria-hidden="true"></span>
          <span class="pt-entry-group-name"></span>
          <span class="pt-entry-group-count"></span>
          <button type="button" class="menu_button pt-icon-btn pt-entry-group-toggle-all-btn">
            <i class="fa-solid" aria-hidden="true"></i>
          </button>
          <button type="button" class="menu_button pt-icon-btn wpt-world-group-move" title="整组移动到另一世界书" aria-label="整组移动到另一世界书">
            <i class="fa-solid fa-right-left"></i>
          </button>
          <button type="button" class="menu_button pt-icon-btn pt-entry-group-edit-btn" title="编辑分组" aria-label="编辑分组">
            <span title="edit" class="fa-solid fa-pencil"></span>
          </button>
          <button type="button" class="menu_button pt-icon-btn pt-entry-group-clear-btn" title="删除分组" aria-label="删除分组">
            <i class="fa-fw fa-solid fa-trash-can"></i>
          </button>
        </div>
      `);

      $header.find('.pt-entry-group-name').text(grouping?.name || '分组');
      $header.find('.pt-entry-group-count').text(String(memberCount));
      const groupToggle = $header.find('.pt-entry-group-toggle-all-btn')
        .prop('disabled', !memberCount)
        .on('click', async function () {
          if (this.disabled) return;
          this.disabled = true;
          try {
            const active = await toggleWorldbookEntryGroup(worldbookName, groupId,
              cache => getLiveEditorDocument(worldbookName, firstEl, cache));
            if ($header[0].isConnected && getCurrentWorldbookName() === worldbookName) {
              for (const uid of orderedMembers) updateEntrySwitch(uidToEl.get(uid), active);
              syncGroupSwitch(groupToggle, { ...grouping, enabledCount: active ? memberCount : 0 });
            }
            queueApplyGrouping();
          } catch (error) {
            notify.error(error.message, undefined, { escapeHtml: true });
          } finally {
            this.disabled = false;
          }
        });
      syncGroupSwitch(groupToggle, grouping);

      $header.attr('data-pt-wi-group', groupId);

      if (firstEl || firstLoose) $(firstEl || firstLoose).before($header);
      else $list.append($header);

      for (const uid of orderedMembers) uidToEl.get(uid).dataset.ptWiGroup = groupId;

      $header.find('.wpt-world-group-move').prop('disabled', !memberCount).on('click', async function () {
        if (this.disabled) return;
        this.disabled = true;
        try {
          const { world_names } = await getWorldInfoModule();
          const choices = world_names.filter(name => name !== worldbookName);
          if (!choices.length) throw new Error('没有其他可用的世界书');
          const target = select([['', '请选择目标世界书'], ...choices.map(name => [name, name])], '');
          const { Popup, POPUP_RESULT } = await import('/scripts/popup.js');
          const content = element('div', { className: 'wpt-world-entry-move' },
            element('h3', { textContent: '整组移动' }),
            element('p', { textContent: '将「' + grouping.name + '」及其中 ' + memberCount + ' 个条目移到目标世界书' }),
            target);
          if (await Popup.show.confirm('', content, worldbookMovePopupHooks(target)) !== POPUP_RESULT.AFFIRMATIVE || !target.value) return;
          const count = await moveWorldbookEntryGrouping(worldbookName, target.value, groupId);
          notify.success('已移动分组及 ' + count + ' 个条目');
        } catch (error) {
          notify.error(error.message, undefined, { escapeHtml: true });
        } finally {
          this.disabled = false;
        }
      });

      const applyGroupVisibility = expanded => {
        for (const uid of orderedMembers) uidToEl.get(uid).style.display = expanded ? '' : 'none';
      };
      applyGroupVisibility(shouldExpand);

      $header.on('click', (e) => {
        if ($(e.target).closest('button, input, select, label, .menu_button, .pt-entry-group-edit-btn, .pt-entry-group-clear-btn, .pt-entry-group-toggle-all-btn').length) {
          return;
        }
        const nextExpanded = !$header.hasClass('is-expanded');
        $header.toggleClass('is-expanded', nextExpanded);
        applyGroupVisibility(nextExpanded);
        groupExpandStates.set(stateKey, nextExpanded);
      });

      $header.find('.pt-entry-group-edit-btn').on('click', (e) => {
        e.stopPropagation();
        showInputDialog('请输入分组名称', grouping?.name || '分组', async (newName) => {
          if (String(newName ?? '') === String(grouping?.name ?? '')) return;
          try {
            await updateWorldbookEntryGrouping(worldbookName, groupId, newName);
            queueApplyGrouping();
            notify.success('分组名称已更新');
          } catch (error) {
            notify.error(error.message, undefined, { escapeHtml: true });
          }
        });
      });

      $header.find('.pt-entry-group-clear-btn').on('click', async (e) => {
        e.stopPropagation();
        if (!confirm('确定要取消这个分组吗？')) return;
        try {
          await removeWorldbookEntryGrouping(worldbookName, groupId);
          resetTempMarks();
          queueApplyGrouping();
          notify.success('分组已取消');
        } catch (error) {
          notify.error(error.message, undefined, { escapeHtml: true });
        }
      });
    }

    lastAppliedSignature = signature;
    lastAppliedListNode = $list[0];
    lastAppliedRows = uidToEl;
    // Our synchronous header insertions and row moves are already accounted
    // for. Reprocessing them would reload and sort the book a second time.
    listObserver?.takeRecords();
  } catch (error) {
    console.warn('读取世界书分组失败', error);
  } finally {
    isApplyingGrouping = false;
    if (applyAgain) {
      applyAgain = false;
      queueApplyGrouping();
    }
  }
}

function bindRangeSelectionEvents($list) {
  const $ = getJQuery();
  let lastRow = null;
  let clickTimer = null;

  $list.on('click.pt-wi-entry-grouping', '.world_entry', function (e) {
    if (!groupingEnabled || e.target.closest?.('input,textarea,select,button,a,.drag-handle,.killSwitch,.inline-drawer-toggle,.inline-drawer-icon,.menu_button,.delete_world_info_entry,.duplicate_world_info_entry')) return;
    clearTimeout(clickTimer);
    if (lastRow === this) {
      lastRow = null;
      e.preventDefault();
      e.stopPropagation();
      showGroupingMenu($(this), e.clientX);
      return;
    }
    lastRow = this;
    clickTimer = setTimeout(() => { lastRow = null; }, 1000);
  });
}

function showInputDialog(title, defaultValue, callback) {
  const $ = getJQuery();
  const vars = CommonStyles.getVars();
  ensureViewportCssVars();

  const dialog = $(`
    <div class="entry-grouping-input-dialog pt-world-range-dialog" style="
      position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; height: 100dvh; height: calc(var(--pt-vh, 1vh) * 100);
      background: rgba(0,0,0,0.5); z-index: 10005;
      display: flex; align-items: center; justify-content: center;
      padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom);">
      <div style="
        background: ${vars.opaqueBgColor}; color: ${vars.textColor}; padding: 20px; border-radius: 12px;
        min-width: 300px; box-shadow: 0 4px 20px rgba(0,0,0,0.3);">
        <div class="dialog-title" style="font-weight: 600; margin-bottom: 12px; white-space: nowrap;"></div>
        <input type="text" class="dialog-input" style="
          width: 100%; padding: 8px; border: 1px solid ${vars.borderColor};
          border-radius: 6px; background: ${vars.inputBg}; color: ${vars.textColor};
          margin-bottom: 12px;">
        <div style="display: flex; flex-direction: row; gap: 8px; justify-content: flex-end;">
          <button type="button" class="dialog-cancel menu_button" style="padding: 6px 16px; white-space: nowrap;">取消</button>
          <button type="button" class="dialog-confirm menu_button" style="padding: 6px 16px; white-space: nowrap;">确定</button>
        </div>
      </div>
    </div>
  `);
  dialog.find('.dialog-title').text(title);
  dialog.find('.dialog-input').val(String(defaultValue ?? ''));

  const $panel = findPanelContainer();
  ($panel.length ? $panel : $('body')).append(dialog);

  dialog.on('pointerdown mousedown touchstart click', (e) => e.stopPropagation());
  dialog.find('.dialog-input').focus().select();

  const closeDialog = (shouldCallback) => {
    const value = String(dialog.find('.dialog-input').val() ?? '').trim();
    dialog.remove();
    if (shouldCallback && value) callback(value);
  };

  dialog.find('.dialog-confirm').on('click', () => closeDialog(true));
  dialog.find('.dialog-cancel').on('click', () => closeDialog(false));
  dialog.find('.dialog-input').on('keypress', (e) => {
    if (e.key === 'Enter') closeDialog(true);
  });
}

function showGroupingMenu($item, x) {
  const $ = getJQuery();
  const worldbookName = getCurrentWorldbookName();
  if (!worldbookName) return;

  const uid = getUidFromWorldEntryEl($item[0]);
  if (!uid) return;

  $('.entry-grouping-menu').remove();
  $(document).off('click.pt-wi-grouping-menu');

  const vars = CommonStyles.getVars();
  const hasMarks = tempMarks.start !== null || tempMarks.end !== null;

  const menu = $(`
    <div class="entry-grouping-menu pt-world-range-menu" style="
      position: fixed;
      background: ${vars.opaqueBgColor}; color: ${vars.textColor}; border: 1px solid ${vars.borderColor};
      border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      z-index: 10004; padding: 4px; min-width: 140px;">
      <div class="menu-item set-start" style="padding: 8px 12px; cursor: pointer; border-radius: 4px; font-size: 14px;">设为分组开始</div>
      <div class="menu-item set-end" style="padding: 8px 12px; cursor: pointer; border-radius: 4px; font-size: 14px;">设为分组结束</div>
      ${hasMarks ? '<div class="menu-item clear-marks" style="padding: 8px 12px; cursor: pointer; border-radius: 4px; font-size: 14px; color: #ef4444;">清除标记</div>' : ''}
    </div>
  `);

  $('body').append(menu);

  // TT's outside-touch handler runs before click on mobile.
  menu.on('pointerdown mousedown touchstart click', (e) => e.stopPropagation());

  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + 6;
  const top = (viewport?.offsetTop ?? 0) + 6;
  const right = left + (viewport?.width ?? window.innerWidth) - 12;
  const bottom = top + (viewport?.height ?? window.innerHeight) - 12;
  const anchor = $item[0].getBoundingClientRect();
  const { width, height } = menu[0].getBoundingClientRect();
  menu.css({
    left: Math.max(left, Math.min(x, right - width)),
    top: Math.max(top, Math.min(anchor.top, bottom - height)),
  });

  menu.find('.menu-item').hover(
    function () { $(this).css('background', vars.sectionBg); },
    function () { $(this).css('background', 'transparent'); },
  );

  const $list = findListContainer();
  const groupedUids = buildGroupedUidsSetFromDom($list);

  const handleMarkComplete = async (isStart) => {
    const otherMark = isStart ? tempMarks.end : tempMarks.start;
    if (otherMark !== null) {
      showInputDialog('请输入分组名称', '分组', async (groupName) => {
        const orderedUids = [...getEntryRows(findListContainer()[0]).keys()];
        const startIndex = orderedUids.indexOf(tempMarks.start);
        const endIndex = orderedUids.indexOf(tempMarks.end);
        if (startIndex === -1 || endIndex === -1) {
          resetTempMarks();
          notify.error('分组锚点无法解析，请重试');
          return;
        }

        const start = Math.min(startIndex, endIndex);
        const end = Math.max(startIndex, endIndex);
        const hasOverlap = orderedUids.slice(start, end + 1).some((id) => groupedUids.has(id));
        if (hasOverlap) {
          resetTempMarks();
          notify.error('选择范围包含已分组条目，请重新选择未分组的范围');
          return;
        }

        try {
          await addWorldbookEntryGrouping(worldbookName, tempMarks.start, tempMarks.end, groupName, orderedUids);
          queueApplyGrouping();
          notify.success('分组已创建');
        } catch (error) {
          notify.error(error.message, undefined, { escapeHtml: true });
        } finally {
          resetTempMarks();
        }
      });
    } else {
      notify.info(`已标记分组${isStart ? '开始' : '结束'}，请继续标记分组${isStart ? '结束' : '开始'}`);
    }
  };

  menu.find('.set-start').on('click', (e) => {
    e.stopPropagation();
    if (groupedUids.has(uid)) {
      notify.info('该条目已在分组中，不能作为分组起点');
      return;
    }
    tempMarks.start = uid;
    menu.remove();
    $(document).off('click.pt-wi-grouping-menu');
    void handleMarkComplete(true);
  });

  menu.find('.set-end').on('click', (e) => {
    e.stopPropagation();
    if (groupedUids.has(uid)) {
      notify.info('该条目已在分组中，不能作为分组终点');
      return;
    }
    tempMarks.end = uid;
    menu.remove();
    $(document).off('click.pt-wi-grouping-menu');
    void handleMarkComplete(false);
  });

  menu.find('.clear-marks').on('click', (e) => {
    e.stopPropagation();
    resetTempMarks();
    menu.remove();
    $(document).off('click.pt-wi-grouping-menu');
    notify.info('已清除临时标记');
  });

  setTimeout(() => {
    if (!menu[0].isConnected) return;
    $(document).one('click.pt-wi-grouping-menu', (e) => {
      if (!$(e.target).closest('.entry-grouping-menu').length) {
        menu.remove();
        $(document).off('click.pt-wi-grouping-menu');
      }
    });
  }, 100);
}

function worldbookMovePopupHooks(select) {
  let dispose;
  return {
    onOpen: ({ dlg }) => {
      if (select.isConnected && !dlg.hasAttribute('closing')) dispose = mountWorldbookDialogSelect(select, dlg);
    },
    onClose: () => dispose?.(),
  };
}

async function openEntryMoveDialog(worldbookName, uid) {
  const api = await getWorldInfoModule();
  const data = await api.loadWorldInfo(worldbookName);
  const entry = data?.entries?.[uid];
  if (!entry) throw new Error('条目已变更');
  const groups = readEntryGroups(data);
  const current = groups.find(group => group.memberUids.includes(uid));
  const destinations = groups.filter(group => group.id !== current?.id);
  const otherBooks = api.world_names.filter(name => name !== worldbookName);
  const groupSelect = select([['', '请选择目标分组'], ...destinations.map(group => [group.id, group.name])], '');
  const worldSelect = select([['', '请选择目标世界书'], ...otherBooks.map(name => [name, name])], '');
  const content = element('div', { className: 'wpt-world-entry-move' },
    element('h3', { textContent: entry.comment || '移动或复制条目' }),
    element('p', { textContent: '当前分组 · ' + (current?.name ?? '未分组') }));
  const { Popup, POPUP_TYPE, POPUP_RESULT } = await import('/scripts/popup.js');
  const { CUSTOM1: move, CUSTOM2: copy, CUSTOM3: assign, CUSTOM4: ungroup } = POPUP_RESULT;
  const buttons = [];
  if (destinations.length) {
    content.append(element('label', {}, '本书内的分组', groupSelect));
    buttons.push({ text: '移动到分组', result: assign });
  }
  if (current) buttons.push({ text: '移出分组', result: ungroup });
  if (otherBooks.length) {
    content.append(element('label', {}, '另一部世界书', worldSelect));
    buttons.push({ text: '移动到世界书', result: move }, { text: '复制到世界书', result: copy });
  }
  if (!buttons.length) {
    notify.info('当前没有可移动的分组或目标世界书');
    return;
  }
  const popup = new Popup(content, POPUP_TYPE.CONFIRM, '', {
    ...worldbookMovePopupHooks(worldSelect),
    leftAlign: true,
    okButton: false,
    cancelButton: '取消',
    customButtons: buttons,
    onClosing: ({ result }) => {
      if (result === assign && !groupSelect.value) {
        notify.info('请选择目标分组');
        return false;
      }
      if ((result === move || result === copy) && !worldSelect.value) {
        notify.info('请选择目标世界书');
        return false;
      }
      return true;
    },
  });
  popup.okButton.style.display = 'none';
  const result = await popup.show();
  if (result === assign || result === ungroup) {
    await moveWorldbookEntryToGroup(worldbookName, uid, result === assign ? groupSelect.value : null);
    queueApplyGrouping();
    notify.success(result === assign ? '条目已移入分组' : '条目已移出分组');
  } else if (result === move || result === copy) {
    await api.moveWorldInfoEntry(worldbookName, worldSelect.value, uid, { deleteOriginal: result === move });
  }
}

function interceptEntryMove(event) {
  if (!groupingEnabled) return;
  const button = event.target.closest?.('.move_entry_button');
  if (!button) return;
  const row = button.closest('.world_entry');
  const name = button.dataset.currentWorld || getCurrentWorldbookName();
  if (!row || !name) return;
  const uid = getUidFromWorldEntryEl(row);
  if (!uid) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  void openEntryMoveDialog(name, uid).catch(error => notify.error(error.message, undefined, { escapeHtml: true }));
}

function onWorldbookUpdated(name) {
  if (name === getCurrentWorldbookName()) queueApplyGrouping();
}

function detachListObserver() {
  clearTimeout(applyGroupingTimer);
  applyGroupingTimer = null;
  listObserver?.disconnect();
  listObserver = null;
  observedSelector?.off('.pt-wi-entry-grouping');
  observedSelector = null;
  if (observedList) {
    observedList[0].removeEventListener('click', interceptEntryMove, true);
    observedList.off('.pt-wi-entry-grouping');
    cleanupGroupingUi(observedList);
    observedList.removeClass('pt-entry-grouping-root');
    observedList = null;
  }
  lastAppliedSignature = null;
  lastAppliedListNode = null;
  lastAppliedRows = null;
  resetTempMarks();
}

function setupListObserver($list, $selector) {
  observedList = $list;
  observedSelector = $selector;
  $list[0].addEventListener('click', interceptEntryMove, true);
  const schedule = (delay) => {
    if (!enabled) return;
    clearTimeout(applyGroupingTimer);
    applyGroupingTimer = setTimeout(queueApplyGrouping, delay);
  };

  // TT appends the page as direct children. Typing, syntax highlighting and
  // select menus inside a row must not reload and sort the whole book.
  listObserver = new MutationObserver(() => schedule(50));
  listObserver.observe($list[0], { childList: true });

  $list
    .on('click.pt-wi-entry-grouping', '[name="entryKillSwitch"]', queueApplyGrouping)
    .on('sortstop.pt-wi-entry-grouping', () => schedule(0));
  bindRangeSelectionEvents($list);
  $selector.on('change.pt-wi-entry-grouping', () => schedule(0));
  schedule(0);
}

export function initWorldbookEntryGroupingUi(useGroups = true) {
  const changed = groupingEnabled !== useGroups;
  groupingEnabled = useGroups;
  if (!enabled) {
    enabled = true;
    const ctx = getSillyTavernContext();
    if (ctx.eventTypes?.WORLDINFO_UPDATED) ctx.eventSource.on(ctx.eventTypes.WORLDINFO_UPDATED, onWorldbookUpdated);
  }
  const $ = getJQuery();
  if (!$?.fn) return;
  watchWorldPages($, getCurrentWorldbookName, () => enabled && groupingEnabled);
  const $list = findListContainer();
  const $selector = $('#world_editor_select');
  // The host initializer also runs when TT replaces either element.
  if (observedList?.[0] !== $list[0] || observedSelector?.[0] !== $selector[0]) {
    detachListObserver();
    if ($list.length) setupListObserver($list, $selector);
  } else if (changed) {
    if (!groupingEnabled) {
      resetTempMarks();
      $list.removeClass('pt-entry-grouping-root');
      $('.pt-world-range-menu, .pt-world-range-dialog').remove();
    }
    queueApplyGrouping();
  }
}

export function destroyWorldbookEntryGroupingUi() {
  enabled = false;
  detachListObserver();

  try {
    const ctx = getSillyTavernContext();
    if (ctx.eventTypes?.WORLDINFO_UPDATED) ctx.eventSource.removeListener(ctx.eventTypes.WORLDINFO_UPDATED, onWorldbookUpdated);
    const $ = getJQuery();
    $('.entry-grouping-menu').remove();
    $('.entry-grouping-input-dialog').remove();
  } catch {
    /* ignore */
  }

  applyGroupingQueued = false;
  isApplyingGrouping = false;
}

export {
  applyGroupingToList,
  queueApplyGrouping,
};
