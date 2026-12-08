import { button, element, select, text } from '../../../modules/ui.js';
import { createGroup, deleteGroup, getThemeCatalog, moveThemes, renameGroup, setThemeGroupCollapsed } from '../features/theme-grouping.js';

export function mountThemeLibrary(host) {
  if (host.dataset.mounted) {
    host.dispatchEvent(new Event('wpt-refresh-themes'));
    return;
  }
  host.dataset.mounted = 'true';
  const selected = new Set();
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
    if (name) target.value = name;
  });
  const move = button('移动所选', () => {
    if (!moveThemes(selected, target.value)) throw new Error('请选择主题和有效的目标分组。');
    selected.clear();
    render();
  });
  host.append(element('div', { className: 'wpt-controls' }, search, add),
    element('div', { className: 'wpt-controls' }, target, move), list);
  function render() {
    const source = document.getElementById('themes');
    if (!source) {
      list.replaceChildren(text('酒馆的主题列表尚未加载。'));
      return;
    }
    const { state, themes } = getThemeCatalog(source);
    const ordered = [...new Set([...state.order.filter(token => token.startsWith('g:')).map(token => token.slice(2)), ...Object.keys(state.groups)])]
      .filter(name => Object.hasOwn(state.groups, name));
    const old = target.value;
    target.replaceChildren(...['', ...ordered].map(name => element('option', { value: name, textContent: name || '未分组' })));
    if (ordered.includes(old)) target.value = old;
    for (const id of selected) if (!themes.has(id)) selected.delete(id);
    move.disabled = !selected.size;
    const used = new Set(Object.values(state.groups).flat());
    const query = search.value.trim().toLocaleLowerCase();
    const cards = [];
    for (const name of [...ordered, '']) {
      const members = name ? state.groups[name] : [...themes.keys()].filter(id => !used.has(id));
      const visible = members.filter(id => themes.has(id) && (!query || (themes.get(id) + ' ' + name).toLocaleLowerCase().includes(query)));
      if (query && !visible.length) continue;
      const expanded = !name || Boolean(query) || !state.collapsed[name];
      const heading = element('div', { className: 'wpt-controls' });
      const label = (name || '未分组') + '（' + visible.length + '）';
      if (name) {
        const toggle = button((expanded ? '▾ ' : '▸ ') + label, () => setThemeGroupCollapsed(name, expanded));
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.disabled = Boolean(query);
        heading.append(toggle, button('改名', async () => {
          const next = await ask('重命名美化分组', name);
          if (next && next !== name && !renameGroup(name, next)) throw new Error('分组已变更或名称重复。');
        }), button('解散', async () => {
          const msg = '解散「' + name + '」并将主题放回未分组？';
          const ok = ctx?.callGenericPopup && ctx.POPUP_TYPE ? await ctx.callGenericPopup(element('p', {textContent:msg}), ctx.POPUP_TYPE.CONFIRM) === 1 : confirm(msg);
          if (ok) deleteGroup(name);
        }));
      } else heading.append(element('strong', { textContent: label }));
      const card = element('section', { className: 'wpt-section wpt-section-body' }, heading);
      if (expanded) for (const id of visible) {
        const box = element('input', { type: 'checkbox', checked: selected.has(id) });
        box.onchange = () => {
          if (box.checked) selected.add(id);
          else selected.delete(id);
          move.disabled = !selected.size;
        };
        card.append(element('label', { className: 'wpt-check' }, box, element('span', { textContent: themes.get(id) })));
      }
      cards.push(card);
    }
    list.replaceChildren(...cards);
  }
  search.addEventListener('input', render);
  host.addEventListener('wpt-refresh-themes', render);
  document.addEventListener('wpt-theme-groups-changed', () => { if (host.isConnected && !host.closest('[hidden]')) render(); });
  const observer = new MutationObserver(() => { if (!host.closest('[hidden]')) render(); });
  const source = document.getElementById('themes');
  if (source) observer.observe(source, { childList: true, subtree: true, characterData: true });
  render();
}
