import { button, element, select, text } from '../../../modules/ui.js';
import { createGroup, deleteGroup, getThemeCatalog, moveThemes, renameGroup, setThemeGroupCollapsed } from '../features/theme-grouping.js';

async function loadInstalledThemeNames() {
  const { getRequestHeaders } = await import('/script.js');
  const response = await fetch('/api/settings/get', {
    method: 'POST',
    headers: getRequestHeaders(),
    body: '{}',
    cache: 'no-cache',
  });
  if (!response.ok) throw new Error('读取 TT 主题失败（HTTP ' + response.status + '）');
  const { themes } = await response.json();
  if (!Array.isArray(themes)) throw new Error('TT 未返回已安装的主题列表');
  return [...new Set(themes.map(theme => typeof theme?.name === 'string' ? theme.name.trim() : '').filter(Boolean))];
}

export function mountThemeLibrary(host) {
  if (host.dataset.mounted) {
    host.dispatchEvent(new Event('wpt-refresh-themes'));
    return;
  }
  const selected = new Set();
  let installedNames = [];
  let sourceRead = false;
  let loading = false;
  let loadError = '';
  const list = element('div', { className: 'wpt-stack' });
  const search = element('input', { type: 'search', className: 'text_pole', placeholder: '搜索美化主题', ariaLabel: '搜索美化主题' });
  const target = select([], '');
  target.setAttribute('aria-label', '目标主题分组');
  const ctx = globalThis.SillyTavern?.getContext?.();
  async function ask(title, initial = '') {
    const value = ctx?.Popup?.show?.input ? await ctx.Popup.show.input(title, '', initial) : prompt(title, initial);
    return value?.trim();
  }
  const add = button('新建分组', async () => {
    const name = await ask('新建美化分组');
    if (name && !createGroup(name)) throw new Error('已存在同名分组。');
    if (name) {
      render();
      target.value = name;
    }
  });
  const move = button('移动所选', () => {
    if (!moveThemes(selected, target.value, installedNames)) throw new Error('请选择主题和有效的目标分组。');
    selected.clear();
    pendingRange = null;
    render();
  });
  let visibleThemes = [];
  let expandedThemes = [];
  let pendingRange = null;
  const selectionCount = element('span', { ariaLive: 'polite' });
  const rangeStatus = element('p', { className: 'wpt-theme-range-status', ariaLive: 'polite', hidden: true });
  const status = element('p', { className: 'wpt-theme-status', ariaLive: 'polite' });
  const reload = button('刷新列表', refresh);
  const selectAll = button('全选当前结果', () => {
    for (const id of visibleThemes) selected.add(id);
    render();
  });
  const clear = button('清空选择', () => {
    selected.clear();
    pendingRange = null;
    render();
  });
  function updateSelection() {
    selectionCount.textContent = '已选 ' + selected.size + ' 项';
    move.disabled = !selected.size;
    clear.disabled = !selected.size && !pendingRange;
    selectAll.disabled = !visibleThemes.some(id => !selected.has(id));
  }
  host.classList.add('wpt-theme-library');
  host.replaceChildren(
    element('div', { className: 'wpt-controls wpt-theme-toolbar' }, add, reload),
    search,
    element('div', { className: 'wpt-controls wpt-theme-toolbar' }, selectAll, clear, selectionCount),
    element('div', { className: 'wpt-controls wpt-theme-toolbar' }, target, move), rangeStatus, status, list);

  function markRange(end, id) {
    if (pendingRange && pendingRange.end !== end) {
      const first = expandedThemes.indexOf(pendingRange.id);
      const last = expandedThemes.indexOf(id);
      if (first !== -1 && last !== -1) {
        for (const theme of expandedThemes.slice(Math.min(first, last), Math.max(first, last) + 1)) selected.add(theme);
        pendingRange = null;
        render();
        return;
      }
    }
    pendingRange = { end, id };
    render();
  }

  async function refresh() {
    if (loading) return;
    loading = true;
    loadError = '';
    render();
    try {
      installedNames = await loadInstalledThemeNames();
    } catch (error) {
      loadError = error.message;
    } finally {
      sourceRead = true;
      loading = false;
      render();
    }
  }
  let watchedSource;
  const observer = new MutationObserver(() => { if (!host.closest('[hidden]')) render(); });
  function render() {
    const source = document.getElementById('themes');
    if (source !== watchedSource) {
      observer.disconnect();
      if (source) observer.observe(source, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['value', 'label'] });
      watchedSource = source;
    }
    const { state, themes } = getThemeCatalog(source, installedNames);
    status.textContent = loading ? '正在读取 TT 的主题列表…' :
      (themes.size ? '已加载 ' + themes.size + ' 个主题' : loadError || 'TT 当前没有返回可管理的主题');
    const ordered = [...new Set([...state.order.filter(token => token.startsWith('g:')).map(token => token.slice(2)), ...Object.keys(state.groups)])]
      .filter(name => Object.hasOwn(state.groups, name));
    const old = target.value;
    target.replaceChildren(...['', ...ordered].map(name => element('option', { value: name, textContent: name || '未分组' })));
    if (ordered.includes(old)) target.value = old;
    if (themes.size) for (const id of selected) if (!themes.has(id)) selected.delete(id);
    const used = new Set(Object.values(state.groups).flat());
    const query = search.value.trim().toLocaleLowerCase();
    const cards = [];
    visibleThemes = [];
    expandedThemes = [];
    for (const name of [...ordered, '']) {
      const members = name ? state.groups[name] : [...themes.keys()].filter(id => !used.has(id));
      const visible = members.filter(id => themes.has(id) && (!query || (themes.get(id) + ' ' + name).toLocaleLowerCase().includes(query)));
      if (query && !visible.length) continue;
      visibleThemes.push(...visible);
      const expanded = !name || Boolean(query) || !state.collapsed[name];
      if (expanded) expandedThemes.push(...visible);
      const heading = element('div', { className: 'wpt-theme-group-heading' });
      const actions = element('div', { className: 'wpt-theme-group-actions' });
      const label = element('strong', { textContent: name || '未分组' });
      const count = element('small', { className: 'wpt-group-count', textContent: `(${visible.length})` });
      if (name) {
        const toggle = button('', () => setThemeGroupCollapsed(name, expanded), name);
        toggle.className = 'wpt-group-title';
        toggle.append(label, count);
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.disabled = Boolean(query);
        heading.append(toggle);
        actions.append(button('改名', async () => {
          const next = await ask('重命名美化分组', name);
          if (next && next !== name && !renameGroup(name, next)) throw new Error('分组已变更或名称重复。');
        }), button('解散', async () => {
          const msg = '解散「' + name + '」并将主题放回未分组？';
          const ok = ctx?.callGenericPopup && ctx.POPUP_TYPE ? await ctx.callGenericPopup(element('p', {textContent:msg}), ctx.POPUP_TYPE.CONFIRM) === 1 : confirm(msg);
          if (ok) deleteGroup(name);
        }));
      } else heading.append(element('div', { className: 'wpt-group-title' }, label, count));
      if (visible.length) {
        const allSelected = visible.every(id => selected.has(id));
        actions.append(button(allSelected ? '取消全选' : '全选本组', () => {
          for (const id of visible) {
            if (allSelected) selected.delete(id);
            else selected.add(id);
          }
          render();
        }));
      }
      heading.append(actions);
      const card = element('section', { className: 'wpt-theme-group-card' }, heading);
      if (expanded) for (const id of visible) {
        const box = element('input', { type: 'checkbox', checked: selected.has(id) });
        box.onchange = () => {
          if (box.checked) selected.add(id);
          else selected.delete(id);
          render();
        };
        const rangeMenu = element('details', { className: 'wpt-theme-range-menu' },
          element('summary', { textContent: '⋯', ariaLabel: themes.get(id) + ' 的选择范围操作' }),
          element('div', {},
            button('选定开头', () => markRange(false, id)),
            button('选定结尾', () => markRange(true, id))));
        card.append(element('div', { className: 'wpt-theme-library-entry' },
          element('label', { className: 'wpt-check' }, box, element('span', { textContent: themes.get(id) })),
          rangeMenu));
      }
      cards.push(card);
    }
    if (query && !cards.length && themes.size) cards.push(text('没有匹配的主题'));
    list.replaceChildren(...cards);
    if (pendingRange && !expandedThemes.includes(pendingRange.id)) pendingRange = null;
    rangeStatus.hidden = !pendingRange;
    rangeStatus.textContent = pendingRange ? '「' + themes.get(pendingRange.id) + '」已选为' +
      (pendingRange.end ? '结尾，请选择开头' : '开头，请选择结尾') : '';
    updateSelection();
  }
  search.addEventListener('input', render);
  host.addEventListener('wpt-refresh-themes', () => {
    render();
    if (!sourceRead || !getThemeCatalog(watchedSource, installedNames).themes.size) void refresh();
  });
  const settingsPanel = document.getElementById('user-settings-block');
  if (settingsPanel) {
    new MutationObserver(() => {
      if (watchedSource !== document.getElementById('themes')) render();
    }).observe(settingsPanel, { childList: true, subtree: true });
  }
  document.addEventListener('wpt-theme-groups-changed', () => { if (host.isConnected && !host.closest('[hidden]')) render(); });
  host.dataset.mounted = 'true';
  void refresh();
}
