import { debounce, getJQuery, getParentWindow, getSillyTavernContext } from './utils.js';
import { CommonStyles } from '../styles/common-styles.js';
import { computeCharacterLinkedWorldbooks } from './worldbook-api.js';
import { loadWorldbookGroupState, normalizeWorldbookGroupState } from './worldbook-group-state.js';
import { bindSelect2AutoClose } from '../features/select2-auto-close.js';
import { installManualSelect2Search, uninstallManualSelect2Search } from './manual-select2-search.js';
import { loadPresetListGroupState } from './preset-list-group-state.js';

const openResultsObservers = new WeakMap();
const pendingRegroups = new WeakMap();
const unshallowRefreshState = new WeakMap();
const openDropdownShields = new WeakMap();
const UI_STYLE_ID = 'pt-worldbook-grouping-ui-styles';
const WORLD_EDITOR_DROPDOWN_WIDTH = '470px';
const WORLD_EDITOR_DROPDOWN_CLASS = 'pt-world-editor-dropdown';
const NATIVE_PRESET_SELECTOR = '#settings_preset_openai';
const CHARACTER_WORLD_SELECTORS = '.character_world select:is(.character_world_info_selector, .character_extra_world_info_selector)';
const NATIVE_WORLD_MOVE_SELECTOR = '#move_entry_target_select';

function getOrCreateCollapseState(selectEl) {
  if (!getOrCreateCollapseState._map) {
    getOrCreateCollapseState._map = new WeakMap();
  }
  const map = getOrCreateCollapseState._map;
  if (map.has(selectEl)) return map.get(selectEl);
  const state = {
    groupExpanded: new Map(),
  };
  map.set(selectEl, state);
  return state;
}

function applyThemeVarsToElement(el) {
  if (!el) return;
  const vars = CommonStyles.getVars();
  el.style.setProperty('--pt-section-bg', vars.sectionBg);
  el.style.setProperty('--pt-border', vars.borderColor);
  el.style.setProperty('--pt-text', vars.textColor);
  el.style.setProperty('--pt-tip', vars.tipColor);
}

function isSelect2Initialized($el) {
  return !!$el?.data?.('select2') || $el?.hasClass?.('select2-hidden-accessible');
}

function injectWorldbookGroupingUiStyles() {
  const doc = getParentWindow()?.document ?? document;
  if (!doc?.head || doc.getElementById(UI_STYLE_ID)) return;

  const style = doc.createElement('style');
  style.id = UI_STYLE_ID;
  style.textContent = `
    .select2-dropdown.${WORLD_EDITOR_DROPDOWN_CLASS} {
      width: ${WORLD_EDITOR_DROPDOWN_WIDTH} !important;
      max-width: calc(100vw - 20px) !important;
      box-sizing: border-box;
    }
    @media (max-width: 540px) {
      .select2-container--open .select2-dropdown.${WORLD_EDITOR_DROPDOWN_CLASS} {
        position: fixed !important;
        left: 10px !important;
        right: 10px !important;
        width: auto !important;
        transform: none !important;
      }
    }

    /* World editor: remove the single-select clear (x) icon */
    #world_editor_select[data-pt-worldbook-selector] + span.select2-container .select2-selection__clear {
      display: none !important;
    }
    /* Global world selector: remove the clear (x) icon */
    #world_info[data-pt-worldbook-selector] + span.select2-container .select2-selection__clear {
      display: none !important;
    }

    .select2-results .pt-wb-group > .select2-results__group {
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 6px;
      user-select: none;
    }
    .select2-results .pt-wb-group[data-pt-collapsible="0"] > .select2-results__group {
      cursor: default;
    }
    .select2-results .pt-wb-group > .select2-results__group::before {
      content: "\\25B6";
      transform: rotate(90deg);
      transition: transform 0.15s ease;
      opacity: 0.85;
    }
    .select2-results .pt-wb-group[data-pt-collapsible="0"] > .select2-results__group::before {
      display: none;
    }
    .select2-results .pt-wb-group:not(.is-expanded) > .select2-results__group::before {
      transform: rotate(0deg);
    }
    .select2-results .pt-wb-group > .select2-results__group .pt-wb-group-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .select2-results .pt-wb-group > .select2-results__group .pt-wb-group-count {
      flex: 0 0 auto;
      margin-left: auto;
      color: var(--pt-tip, inherit);
      font-weight: 500;
    }
    .select2-results .pt-wb-group.pt-wb-subgroup > .select2-results__group {
      font-weight: 600;
      opacity: 0.95;
    }
    .select2-results .pt-wb-group.pt-wb-subgroup .select2-results__options--nested .select2-results__option {
      padding-left: 3em;
    }
  `;
  doc.head.appendChild(style);
}

function removeWorldbookGroupingUiStyles() {
  const doc = getParentWindow()?.document ?? document;
  if (doc?.querySelector(NATIVE_PRESET_SELECTOR + '.wpt-native-preset-select, #preset-transfer-modal')) return;
  doc?.getElementById?.(UI_STYLE_ID)?.remove?.();
}

function ensureWorldEditorSelect2($select) {
  const $ = getJQuery();
  if (typeof $.fn?.select2 !== 'function') return false;
  if (isSelect2Initialized($select)) return true;

  const placeholder = $select.find('option[value=""]').text() || undefined;
  const dropdownParent = $select.closest('body');
  $select.select2({
    width: 'resolve',
    placeholder,
    minimumResultsForSearch: 0,
    searchInputPlaceholder: '搜索世界书…',
    allowClear: false,
    dropdownCssClass: WORLD_EDITOR_DROPDOWN_CLASS,
    dropdownParent,
  });
  $select.data('ptWorldbookGroupingSelect2Injected', true);
  return true;
}

function ensureGlobalWorldSelect2($select) {
  const $ = getJQuery();
  if (typeof $.fn?.select2 !== 'function') return false;
  if (isSelect2Initialized($select)) return true;

  const dropdownParent = $select.closest('body');
  $select.select2({
    width: '100%',
    placeholder: '搜索/选择全局世界书…',
    allowClear: false,
    closeOnSelect: false,
    dropdownParent,
  });
  $select.data('ptWorldbookGroupingSelect2Injected', true);
  return true;
}

function clearInjectedGroups($results) {
  $results.find('.pt-wb-group').remove();
  $results.off('click.pt-wb-grouping');
}

function getOpenSelect2ResultsRoot(selectEl) {
  const $ = getJQuery();
  const $select = $(selectEl);
  const instance = $select.data('select2');
  if (instance?.results?.$results?.length) return instance.results.$results;
  const $dropdown = instance?.$dropdown ? $(instance.$dropdown) : $('.select2-container--open .select2-dropdown').first();
  if (!$dropdown?.length) return null;
  return $dropdown.find('.select2-results__options').first();
}

function getSelect2DropdownElement(selectEl) {
  const $ = getJQuery();
  const $select = $(selectEl);
  const instance = $select.data('select2');
  const raw = instance?.$dropdown;
  if (!raw) return null;
  const $dropdown = $(raw);
  if (!$dropdown.length) return null;
  if ($dropdown.hasClass('select2-dropdown')) return $dropdown[0];
  return $dropdown.find('.select2-dropdown').first()[0] || null;
}

function applyWorldEditorDropdownMobileClamp(selectEl) {
  if (!selectEl || selectEl.id !== 'world_editor_select') return;
  const dropdownEl = getSelect2DropdownElement(selectEl);
  if (!dropdownEl) return;

  // Ensure the dropdown gets our styling even if Select2 was initialized elsewhere.
  dropdownEl.classList?.add?.(WORLD_EDITOR_DROPDOWN_CLASS);

  const win = getParentWindow();
  const isSmall = (win?.innerWidth ?? window.innerWidth) <= 540;
  if (!isSmall) return;

  dropdownEl.style.setProperty('position', 'fixed', 'important');
  dropdownEl.style.setProperty('left', '10px', 'important');
  dropdownEl.style.setProperty('right', '10px', 'important');
  dropdownEl.style.setProperty('width', 'auto', 'important');
  dropdownEl.style.setProperty('max-width', 'calc(100vw - 20px)', 'important');
  dropdownEl.style.setProperty('transform', 'none', 'important');
}

function clearWorldEditorDropdownMobileClamp(selectEl) {
  if (!selectEl || selectEl.id !== 'world_editor_select') return;
  const dropdownEl = getSelect2DropdownElement(selectEl);
  if (!dropdownEl) return;
  dropdownEl.style.removeProperty('position');
  dropdownEl.style.removeProperty('left');
  dropdownEl.style.removeProperty('right');
  dropdownEl.style.removeProperty('width');
  dropdownEl.style.removeProperty('max-width');
  dropdownEl.style.removeProperty('transform');
}

function isCoarsePointer() {
  const win = getParentWindow();
  try {
    if (typeof win?.matchMedia === 'function') {
      return !!win.matchMedia('(pointer: coarse)').matches;
    }
  } catch {
    // ignore
  }
  return Boolean(win?.navigator?.maxTouchPoints) || (win?.innerWidth ?? window.innerWidth) <= 768;
}

function installOpenDropdownInteractionShield(selectEl) {
  if (!selectEl || selectEl.id !== 'world_editor_select') return;
  if (!isCoarsePointer()) return;

  const $ = getJQuery();
  const dropdownEl = getSelect2DropdownElement(selectEl);
  if (!dropdownEl) return;

  const existing = openDropdownShields.get(selectEl);
  if (existing?.dropdownEl === dropdownEl) return;

  const events = 'touchstart.pt-wb-shield pointerdown.pt-wb-shield mousedown.pt-wb-shield click.pt-wb-shield';
  const stopBubble = (e) => e.stopPropagation();

  const $dropdown = $(dropdownEl);
  $dropdown.off(events).on(events, stopBubble);
  $dropdown.find('.select2-search').off(events).on(events, stopBubble);
  $dropdown.find('.select2-search__field').off(events).on(events, stopBubble);
  $dropdown.find('.select2-results').off(events).on(events, stopBubble);

  openDropdownShields.set(selectEl, { dropdownEl, events });
}

function uninstallOpenDropdownInteractionShield(selectEl) {
  const st = openDropdownShields.get(selectEl);
  if (!st?.dropdownEl) return;

  const $ = getJQuery();
  const $dropdown = $(st.dropdownEl);
  $dropdown.off(st.events);
  $dropdown.find('.select2-search').off(st.events);
  $dropdown.find('.select2-search__field').off(st.events);
  $dropdown.find('.select2-results').off(st.events);

  openDropdownShields.delete(selectEl);
}

function getSelect2SearchValue(selectEl) {
  const $ = getJQuery();
  const instance = $(selectEl).data('select2');
  const $input = selectEl.multiple ? instance?.selection?.$search : instance?.dropdown?.$search;
  return String($input?.val() ?? '').trim();
}

async function regroupOpenSelect2Results(selectEl) {
  const $ = getJQuery();
  const $results = getOpenSelect2ResultsRoot(selectEl);
  if (!$results?.length) return;

  const request = Symbol();
  pendingRegroups.set(selectEl, request);

  applyThemeVarsToElement($results[0]);

  const isPreset = selectEl.matches(NATIVE_PRESET_SELECTOR) ||
    selectEl.closest('#preset-transfer-modal')?.dataset.ptAdapter === 'preset';
  const boundSet = isPreset ? null : await computeCharacterLinkedWorldbooks();
  if (pendingRegroups.get(selectEl) !== request || !$results[0].isConnected || !$(selectEl).data('select2')?.isOpen()) return;
  const state = getOrCreateCollapseState(selectEl);
  const searchValue = getSelect2SearchValue(selectEl);
  const forceExpandAll = searchValue.length > 0;

  // In `lazyLoadCharacters` mode, the character list is shallow and doesn't include `extensions.world`.
  // Kick off an async refresh once per open dropdown to populate cache and regroup without blocking UI.
  try {
    const characters = isPreset ? [] : getSillyTavernContext()?.characters;
    const hasShallow = Array.isArray(characters) && characters.some(c => c?.shallow);
    if (hasShallow) {
      const st = unshallowRefreshState.get(selectEl) ?? { inFlight: false, done: false };
      if (!st.inFlight && !st.done) {
        st.inFlight = true;
        unshallowRefreshState.set(selectEl, st);

        void computeCharacterLinkedWorldbooks({ unshallow: true })
          .catch(() => null)
          .then(() => {
            st.inFlight = false;
            st.done = true;
            unshallowRefreshState.set(selectEl, st);

            // Only regroup if the dropdown is still open for this select.
            const $stillOpen = getOpenSelect2ResultsRoot(selectEl);
            if ($stillOpen?.length) {
              void regroupOpenSelect2Results(selectEl);
            }
          });
      }
    }
  } catch {
    // ignore
  }

  const observer = openResultsObservers.get(selectEl);
  if (observer) observer.disconnect();

  try {
    const excludedNames = new Set(
      $(selectEl)
        .find('option[value=""]')
        .map((_, o) => String(o.textContent ?? '').trim())
        .get()
        .filter(Boolean),
    );

    const optionItems = $results
      .find(
        'li.select2-results__option[aria-selected], li.select2-results__option[role="treeitem"], li.select2-results__option[role="option"]',
      )
      .detach()
      .toArray();

    clearInjectedGroups($results);

    if (!optionItems.length) return;

    const pinnedItems = [];
    const byName = new Map();
    const orderNames = [];
    for (const li of optionItems) {
      const name = String($(li).text() ?? '').trim();
      if (!name) continue;
      if (excludedNames.has(name)) {
        pinnedItems.push(li);
        continue;
      }
      byName.set(name, li);
      orderNames.push(name);
    }

    const presetState = isPreset ? loadPresetListGroupState() : null;
    const groupState = isPreset ? null : normalizeWorldbookGroupState(loadWorldbookGroupState());
    const isExpanded = (groupKey, title) => forceExpandAll ||
      (state.groupExpanded.get(groupKey) ?? (isPreset ? presetState.collapsed?.[title] === false : false));

    const createCollapsibleGroupNode = ({ groupKey, title, count, children, expanded }) => {
      const group = document.createElement('li');
      group.className = 'select2-results__option select2-results__option--group pt-wb-group pt-wb-subgroup';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', title);
      group.setAttribute('data-pt-level', 'group');
      group.setAttribute('data-pt-group', groupKey);
      group.setAttribute('data-pt-collapsible', '1');

      const strong = document.createElement('strong');
      strong.className = 'select2-results__group';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'pt-wb-group-title';
      titleSpan.textContent = title;

      const countSpan = document.createElement('span');
      countSpan.className = 'pt-wb-group-count';
      countSpan.textContent = `(${count})`;

      strong.appendChild(titleSpan);
      strong.appendChild(countSpan);

      const list = document.createElement('ul');
      list.className = 'select2-results__options select2-results__options--nested';
      list.setAttribute('role', 'none');

      group.classList.toggle('is-expanded', expanded);
      list.style.display = expanded ? '' : 'none';

      for (const child of children) list.appendChild(child);

      group.appendChild(strong);
      group.appendChild(list);
      return group;
    };

    const GROUP_TOKEN_PREFIX = 'g:';
    const ITEM_TOKEN_PREFIX = isPreset ? 'p:' : 'w:';
    const parseOrderToken = (raw) => {
      const token = String(raw ?? '').trim();
      if (!token) return { type: 'empty', value: '' };
      if (token.startsWith(GROUP_TOKEN_PREFIX)) return { type: 'group', value: token.slice(GROUP_TOKEN_PREFIX.length).trim() };
      if (token.startsWith(ITEM_TOKEN_PREFIX)) return { type: 'item', value: token.slice(ITEM_TOKEN_PREFIX.length).trim() };
      return { type: 'unknown', value: token };
    };

    const bucket = presetState ?? groupState?.flat ?? {};
    const bucketGroups = bucket.groups && typeof bucket.groups === 'object' ? bucket.groups : {};

    const titles = groupState?.prefs?.titles ?? {};
    const enabled = groupState?.prefs?.enabled ?? {};

    const LEGACY_BOUND_TITLE = '\u5df2\u7ed1\u5b9a\u89d2\u8272';
    const LEGACY_UNBOUND_TITLE = '\u672a\u7ed1\u5b9a\u89d2\u8272';

    const boundTitle = String(titles?.bound ?? '').trim() || LEGACY_BOUND_TITLE;
    const unboundTitle = String(titles?.unbound ?? '').trim() || LEGACY_UNBOUND_TITLE;

    const boundEnabled = !isPreset && enabled?.bound !== false;
    const unboundEnabled = !isPreset && enabled?.unbound !== false;

    // Treat both the current titles and the legacy default titles as "auto groups" to avoid duplicate leftovers
    // when users rename titles or upgrade from older versions.
    const autoGroupNames = new Set(isPreset ? [] : [boundTitle, unboundTitle, LEGACY_BOUND_TITLE, LEGACY_UNBOUND_TITLE]);
    const boundGroupNames = new Set([boundTitle, LEGACY_BOUND_TITLE].filter(Boolean));
    const unboundGroupNames = new Set([unboundTitle, LEGACY_UNBOUND_TITLE].filter(Boolean));

    const normalizeAutoGroupName = (rawName) => {
      const name = String(rawName ?? '').trim();
      if (!name) return '';
      if (!autoGroupNames.has(name)) return name;
      if (boundGroupNames.has(name)) return boundTitle;
      if (unboundGroupNames.has(name)) return unboundTitle;
      return name;
    };

    const normalizedGroups = Object.create(null);
    const manualGroupedNames = new Set();

    for (const [name, members] of Object.entries(bucketGroups)) {
      const groupName = String(name ?? '').trim();
      if (!groupName || autoGroupNames.has(groupName)) continue;
      const filtered = [...new Set((Array.isArray(members) ? members : [])
        .map((x) => String(x ?? '').trim())
        .filter((x) => byName.has(x) && !manualGroupedNames.has(x)))];
      if (!filtered.length) continue;
      normalizedGroups[groupName] = filtered;
      for (const n of filtered) manualGroupedNames.add(n);
    }

    const normalizeExistingAutoMembers = ({ groupNames, shouldKeep }) => {
      const merged = [];
      const seen = new Set();

      for (const groupName of groupNames) {
        const members = bucketGroups[groupName];
        if (!Array.isArray(members)) continue;
        for (const raw of members) {
          const name = String(raw ?? '').trim();
          if (!name || seen.has(name) || !byName.has(name) || manualGroupedNames.has(name)) continue;
          if (!shouldKeep(name)) continue;
          seen.add(name);
          merged.push(name);
        }
      }

      return { merged, seen };
    };

    const buildAutoGroupMembers = ({ isBound, enabled: isEnabled }) => {
      if (!isEnabled) return [];

      const groupNamesToMerge = isBound
        ? [boundTitle, LEGACY_BOUND_TITLE, LEGACY_UNBOUND_TITLE, unboundTitle]
        : [unboundTitle, LEGACY_UNBOUND_TITLE, LEGACY_BOUND_TITLE, boundTitle];

      // Only keep members that still match the current binding status; this makes the group dynamic.
      const { merged, seen } = normalizeExistingAutoMembers({
        groupNames: groupNamesToMerge,
        shouldKeep: (name) => Boolean(boundSet?.has?.(name)) === isBound,
      });

      for (const name of orderNames) {
        if (!name || seen.has(name) || manualGroupedNames.has(name)) continue;
        const currentIsBound = Boolean(boundSet?.has?.(name));
        if (currentIsBound !== isBound) continue;
        seen.add(name);
        merged.push(name);
      }

      return merged;
    };

    const unboundAutoMembers = buildAutoGroupMembers({ isBound: false, enabled: unboundEnabled });
    const boundAutoMembers = buildAutoGroupMembers({ isBound: true, enabled: boundEnabled });

    if (unboundAutoMembers.length) normalizedGroups[unboundTitle] = unboundAutoMembers;
    if (boundAutoMembers.length) normalizedGroups[boundTitle] = boundAutoMembers;

    const groupedNames = new Set();
    for (const members of Object.values(normalizedGroups)) {
      for (const n of members) groupedNames.add(n);
    }
    const ungroupedNames = orderNames.filter((n) => !groupedNames.has(n));

    const renderedGroups = new Set();
    const renderedItems = new Set();
    const nodes = [];
    const ungroupedPresetOptions = [];

    const order = Array.isArray(bucket.order) ? bucket.order : [];
    for (const raw of order) {
      const parsed = parseOrderToken(raw);
      if (parsed.type === 'group') {
        const groupName = normalizeAutoGroupName(parsed.value);
        const members = normalizedGroups[groupName];
        if (!groupName || !members || !members.length || renderedGroups.has(groupName)) continue;
        renderedGroups.add(groupName);

        const groupKey = encodeURIComponent(groupName);
        const expanded = isExpanded(groupKey, groupName);
        nodes.push(
          createCollapsibleGroupNode({
            groupKey,
            title: groupName,
            count: members.length,
            children: members.map((n) => byName.get(n)).filter(Boolean),
            expanded,
          }),
        );
        continue;
      }

      if (parsed.type === 'item') {
        const name = String(parsed.value ?? '').trim();
        if (!name || renderedItems.has(name) || groupedNames.has(name)) continue;
        const li = byName.get(name);
        if (!li) continue;
        renderedItems.add(name);
        (isPreset ? ungroupedPresetOptions : nodes).push(li);
      }
    }

    for (const groupName of Object.keys(normalizedGroups)) {
      if (renderedGroups.has(groupName)) continue;
      renderedGroups.add(groupName);

      const groupKey = encodeURIComponent(groupName);
      const expanded = isExpanded(groupKey, groupName);
      nodes.push(
        createCollapsibleGroupNode({
          groupKey,
          title: groupName,
          count: normalizedGroups[groupName].length,
          children: normalizedGroups[groupName].map((n) => byName.get(n)).filter(Boolean),
          expanded,
        }),
      );
    }

    const remaining = [...ungroupedPresetOptions,
      ...ungroupedNames.filter(name => !renderedItems.has(name)).map(name => byName.get(name))];
    if (isPreset && remaining.length) {
      nodes.push(createCollapsibleGroupNode({
        groupKey: 'ungrouped:', title: '未分组', count: remaining.length, children: remaining,
        expanded: forceExpandAll || (state.groupExpanded.get('ungrouped:') ?? false),
      }));
    } else nodes.push(...remaining);

    const fragment = document.createDocumentFragment();
    for (const item of pinnedItems) fragment.appendChild(item);
    for (const node of nodes) fragment.appendChild(node);

    $results.empty().append(fragment);

    $results.on('click.pt-wb-grouping', '.pt-wb-group > .select2-results__group', function (e) {
      e.preventDefault();
      e.stopPropagation();

      const $group = $(this).closest('.pt-wb-group');
      const level = String($group.attr('data-pt-level') ?? '');
      const groupKey = String($group.attr('data-pt-group') ?? '');
      if (!level || !groupKey) return;
      if (getSelect2SearchValue(selectEl)) return;
      if (String($group.attr('data-pt-collapsible') ?? '') !== '1') return;

      const nextExpanded = !$group.hasClass('is-expanded');
      $group.toggleClass('is-expanded', nextExpanded);
      $group.children('ul.select2-results__options--nested').first().css('display', nextExpanded ? '' : 'none');

      const collapseState = getOrCreateCollapseState(selectEl);
      if (level === 'group') collapseState.groupExpanded.set(groupKey, nextExpanded);
    });
  } finally {
    if (observer) observer.observe($results[0], { childList: true, subtree: true });
  }
}

function installSelect2GroupingHandlers(selectEl) {
  const $ = getJQuery();
  const $select = $(selectEl);

  installManualSelect2Search($select);
  if ($select.data('ptWorldbookGroupingBound')) return;
  $select.data('ptWorldbookGroupingBound', true);

  let closeOnHideTimer = null;
  const stopCloseOnHideMonitor = () => {
    if (!closeOnHideTimer) return;
    clearInterval(closeOnHideTimer);
    closeOnHideTimer = null;
  };

  const getSelect2Container = () => {
    const inst = $select.data('select2');
    const $container = inst?.$container ? $(inst.$container) : null;
    if ($container?.length) return $container;
    const $next = $select.next('.select2');
    return $next?.length ? $next : null;
  };

  const startCloseOnHideMonitor = () => {
    if (closeOnHideTimer) return;
    closeOnHideTimer = setInterval(() => {
      try {
        const $container = getSelect2Container();
        if (!$container?.length) return;
        if ($container.is(':visible')) return;
        if (typeof $select.select2 === 'function') $select.select2('close');
      } catch {
        // ignore
      }
    }, 200);
  };

  $select.data('ptWorldbookGroupingCloseMonitorStop', stopCloseOnHideMonitor);

  const regroupDebounced = debounce(() => {
    void regroupOpenSelect2Results(selectEl);
  }, 0);

  const ensureObserver = () => {
    const existing = openResultsObservers.get(selectEl);
    if (existing) return;
    const $results = getOpenSelect2ResultsRoot(selectEl);
    if (!$results?.length) return;
    const observer = new MutationObserver(() => regroupDebounced());
    observer.observe($results[0], { childList: true, subtree: true });
    openResultsObservers.set(selectEl, observer);
  };

  const stopObserver = () => {
    const observer = openResultsObservers.get(selectEl);
    if (observer) observer.disconnect();
    openResultsObservers.delete(selectEl);
  };

  $select
    .off('select2:open.pt-wb-grouping')
    .on('select2:open.pt-wb-grouping', () => {
      applyWorldEditorDropdownMobileClamp(selectEl);
      installOpenDropdownInteractionShield(selectEl);
      startCloseOnHideMonitor();
      regroupDebounced();
      setTimeout(ensureObserver, 0);

      // Listen for scroll events on parent containers to close Select2
      // For world_popup (world book edit interface)
      const $worldPopup = $select.closest('#world_popup');
      if ($worldPopup.length) {
        const scrollHandler = () => {
          if (isSelect2Initialized($select) && $select.data('select2')?.isOpen?.()) {
            $select.select2('close');
          }
        };
        $worldPopup.off('scroll.pt-wb-grouping').on('scroll.pt-wb-grouping', scrollHandler);
      }

      // For WIMultiSelector (global world book selector)
      const $wiMultiSelector = $select.closest('#WIMultiSelector');
      if ($wiMultiSelector.length) {
        const scrollHandler = () => {
          if (isSelect2Initialized($select) && $select.data('select2')?.isOpen?.()) {
            $select.select2('close');
          }
        };
        $wiMultiSelector.off('scroll.pt-wb-grouping').on('scroll.pt-wb-grouping', scrollHandler);
      }
    })
    .off('select2:close.pt-wb-grouping')
    .on('select2:close.pt-wb-grouping', () => {
      stopCloseOnHideMonitor();
      uninstallOpenDropdownInteractionShield(selectEl);
      const $results = getOpenSelect2ResultsRoot(selectEl);
      $results?.off?.('click.pt-wb-grouping');
      stopObserver();
      clearWorldEditorDropdownMobileClamp(selectEl);

      // Clean up scroll handlers
      $select.closest('#world_popup').off('scroll.pt-wb-grouping');
      $select.closest('#WIMultiSelector').off('scroll.pt-wb-grouping');
    });
}

function uninstallSelect2GroupingHandlers(selectEl) {
  const $ = getJQuery();
  const $select = $(selectEl);
  uninstallManualSelect2Search($select);
  const stopMonitor = $select.data('ptWorldbookGroupingCloseMonitorStop');
  if (typeof stopMonitor === 'function') stopMonitor();
  $select.removeData('ptWorldbookGroupingCloseMonitorStop');
  $select.removeData('ptWorldbookGroupingBound');
  $select.off('.pt-wb-grouping');
  uninstallOpenDropdownInteractionShield(selectEl);
  const observer = openResultsObservers.get(selectEl);
  if (observer) observer.disconnect();
  openResultsObservers.delete(selectEl);
}

let nativePresetGroupingBound = false;

function ensureNativePresetSelector() {
  const $ = getJQuery();
  if (typeof $?.fn?.select2 !== 'function') return;
  const $select = $(NATIVE_PRESET_SELECTOR);
  if (!$select.length) return;
  if (!$select.data('select2')) {
    $select.select2({
      width: '100%',
      dropdownParent: $select.closest('#left-nav-panel').length ? $select.closest('#left-nav-panel') : $(document.body),
      minimumResultsForSearch: 0,
      searchInputPlaceholder: '搜索预设…',
    });
  }
  injectWorldbookGroupingUiStyles();
  $select.addClass('wpt-native-preset-select');
  $select.data('select2')?.dropdown?.$search?.off('click.wptDrawerSearch').on('click.wptDrawerSearch', event => event.stopPropagation());
  installSelect2GroupingHandlers($select[0]);
  bindSelect2AutoClose('left-nav-panel', { requiredClass: 'openDrawer' });
  return $select;
}

export function initNativePresetListGrouping() {
  ensureNativePresetSelector()?.trigger('change.select2');
  if (nativePresetGroupingBound) return;
  nativePresetGroupingBound = true;
  const onPresetSelectorInteraction = event => {
    if (event.target.closest?.(NATIVE_PRESET_SELECTOR + ', ' + NATIVE_PRESET_SELECTOR + ' + .select2')) {
      ensureNativePresetSelector();
    }
  };
  document.addEventListener('pointerdown', onPresetSelectorInteraction, true);
  document.addEventListener('focusin', onPresetSelectorInteraction, true);
}

export function mountTransferContainerSelectors($modal, label) {
  const $ = getJQuery();
  if (typeof $?.fn?.select2 !== 'function' || !$modal.length) return;
  injectWorldbookGroupingUiStyles();
  const widgets = [];
  $modal.find('#left-preset, #right-preset').each(function () {
    const $select = $(this);
    $select.attr('aria-label', (this.id === 'left-preset' ? '左侧' : '右侧') + label);
    $select.select2({
      width: '100%',
      dropdownParent: $modal,
      minimumResultsForSearch: 0,
      searchInputPlaceholder: '搜索' + label + '…',
    });
    installSelect2GroupingHandlers(this);
    widgets.push([this, $select.data('select2')]);
  });
  bindSelect2AutoClose('preset-transfer-modal');
  const modal = $modal[0];
  const observer = new MutationObserver(() => {
    if (modal.isConnected) return;
    observer.disconnect();
    for (const [select, widget] of widgets) {
      uninstallSelect2GroupingHandlers(select);
      if (widget?.isOpen()) widget.close();
      widget?.destroy();
    }
  });
  observer.observe(modal.parentNode, { childList: true });
}

function findWorldbookSelects() {
  const $ = getJQuery();
  return {
    $globalWorldSelect: $('#world_info'),
    $worldEditorSelect: $('#world_editor_select'),
  };
}

export function mountWorldbookDialogSelect(select, dialog) {
  const $ = getJQuery();
  if (typeof $?.fn?.select2 !== 'function') return;
  const $select = $(select);
  const injected = !$select.data('select2');
  if (injected) {
    $select.select2({
      width: '100%',
      dropdownParent: $(dialog),
      minimumResultsForSearch: 0,
      searchInputPlaceholder: '搜索世界书…',
      ...(select.multiple ? { placeholder: '选择附加世界书…', closeOnSelect: false, allowClear: true } : {}),
    });
  }
  injectWorldbookGroupingUiStyles();
  dialog.classList.add('wpt-worldbook-select-dialog');
  installSelect2GroupingHandlers(select);

  if (select.matches(NATIVE_WORLD_MOVE_SELECTOR)) {
    // TauriTavern's native move dialog reads the target in a DOM change listener.
    $select.on('select2:select.pt-world-move', () => select.dispatchEvent(new Event('change', { bubbles: true })));
  }
  const widget = $select.data('select2');
  return () => {
    if (widget.isOpen()) widget.close();
    $select.off('.pt-world-move');
    uninstallSelect2GroupingHandlers(select);
    if (injected || !dialog.isConnected) widget.destroy();
  };
}

const worldbookDialogs = new Map();
let worldbookDialogObserver;

function watchWorldbookDialog(dialog) {
  if (!dialog.matches('dialog.popup') || worldbookDialogs.has(dialog)) return;
  const selects = [...dialog.querySelectorAll(`${CHARACTER_WORLD_SELECTORS}, ${NATIVE_WORLD_MOVE_SELECTOR}`)];
  if (!selects.length) return;
  const disposers = [];

  function mount() {
    // TT initializes the desktop auxiliary selector in its onOpen callback,
    // immediately after removing the opening attribute.
    if (!dialog.open || dialog.hasAttribute('opening') || dialog.hasAttribute('closing')) return;
    for (const select of selects) {
      const dispose = mountWorldbookDialogSelect(select, dialog);
      if (dispose) disposers.push(dispose);
    }
    openingObserver.disconnect();
  }

  const openingObserver = new MutationObserver(mount);
  worldbookDialogs.set(dialog, () => {
    openingObserver.disconnect();
    for (const dispose of disposers) dispose();
    dialog.classList.remove('wpt-worldbook-select-dialog');
  });
  openingObserver.observe(dialog, { attributes: true, attributeFilter: ['open', 'opening'] });
  mount();
}

function watchWorldbookDialogs() {
  if (worldbookDialogObserver || !document.body) return;
  worldbookDialogObserver = new MutationObserver(records => {
    for (const { addedNodes, removedNodes } of records) {
      for (const node of addedNodes) if (node instanceof HTMLDialogElement && node.isConnected) watchWorldbookDialog(node);
      for (const node of removedNodes) {
        if (node.isConnected || !worldbookDialogs.has(node)) continue;
        worldbookDialogs.get(node)();
        worldbookDialogs.delete(node);
      }
    }
  });
  worldbookDialogObserver.observe(document.body, { childList: true });
  for (const dialog of document.body.querySelectorAll(':scope > dialog.popup')) watchWorldbookDialog(dialog);
}

let enabled = false;
let retryTimer = null;

async function tryInit() {
  const $ = getJQuery();
  if (!$?.fn) return false;

  try {
    const { $globalWorldSelect, $worldEditorSelect } = findWorldbookSelects();
    injectWorldbookGroupingUiStyles();
    for (const [$select, ensure] of [[$globalWorldSelect, ensureGlobalWorldSelect2], [$worldEditorSelect, ensureWorldEditorSelect2]]) {
      if ($select.length && ensure($select)) {
        $select.attr('data-pt-worldbook-selector', '');
        installSelect2GroupingHandlers($select[0]);
      }
    }

    // 绑定滚动自动关闭逻辑
    bindSelect2AutoClose('world_popup');
    bindSelect2AutoClose('WIMultiSelector');

    return !!($globalWorldSelect.data('ptWorldbookGroupingBound') && $worldEditorSelect.data('ptWorldbookGroupingBound'));
  } catch {
    return false;
  }
}

export function initWorldbookGroupingUi() {
  if (enabled) { void tryInit(); return; }
  enabled = true;
  watchWorldbookDialogs();
  document.addEventListener('pointerdown', ensureWorldSelectorOnInteraction, true);
  document.addEventListener('focusin', ensureWorldSelectorOnInteraction, true);

  const attempt = async () => {
    if (!enabled) return;
    const ok = await tryInit();
    if (ok) return;
    retryTimer = setTimeout(attempt, 1000);
  };

  void attempt();
}

function ensureWorldSelectorOnInteraction(event) {
  if (event.target.closest?.('#world_editor_select, #world_info, #world_editor_select + .select2, #world_info + .select2')) void tryInit();
}

export function destroyWorldbookGroupingUi() {
  enabled = false;
  worldbookDialogObserver?.disconnect();
  worldbookDialogObserver = null;
  for (const dispose of worldbookDialogs.values()) dispose();
  worldbookDialogs.clear();
  document.removeEventListener('pointerdown', ensureWorldSelectorOnInteraction, true);
  document.removeEventListener('focusin', ensureWorldSelectorOnInteraction, true);
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  removeWorldbookGroupingUiStyles();

  const { $globalWorldSelect, $worldEditorSelect } = findWorldbookSelects();
  $globalWorldSelect.add($worldEditorSelect).removeAttr('data-pt-worldbook-selector');
  if ($globalWorldSelect?.length) {
    uninstallSelect2GroupingHandlers($globalWorldSelect[0]);
    const injected = !!$globalWorldSelect.data('ptWorldbookGroupingSelect2Injected');
    if (injected && isSelect2Initialized($globalWorldSelect) && typeof $globalWorldSelect.select2 === 'function') {
      try {
        $globalWorldSelect.select2('destroy');
      } catch {
        // ignore
      }
    }
    $globalWorldSelect.removeData('ptWorldbookGroupingSelect2Injected');
  }
  if ($worldEditorSelect?.length) {
    uninstallSelect2GroupingHandlers($worldEditorSelect[0]);
    const injected = !!$worldEditorSelect.data('ptWorldbookGroupingSelect2Injected');
    if (injected && isSelect2Initialized($worldEditorSelect) && typeof $worldEditorSelect.select2 === 'function') {
      try {
        $worldEditorSelect.select2('destroy');
      } catch {
        // ignore
      }
    }
    $worldEditorSelect.removeData('ptWorldbookGroupingSelect2Injected');
  }
}
