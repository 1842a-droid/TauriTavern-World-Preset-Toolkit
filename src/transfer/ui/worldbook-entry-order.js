import { prioritizeWorldEntries, readEntryGroups } from '../features/worldbook-entry-grouping.js';
import { getWorldInfoModule } from '../core/worldbook-api.js';
import { getSillyTavernContext } from '../core/utils.js';

const sources = new WeakMap();
let worldApi;
let installed = false;

export function sortSettings() {
  const settings = getSillyTavernContext().extensionSettings?.worldPresetToolkit;
  return {
    worldGroupsFirst: settings?.worldGroupsFirst ?? true,
    worldEnabledFirst: settings?.worldEnabledFirst ?? false,
  };
}

function sortedEntries(entries, groups, settings) {
  if (!settings.worldEnabledFirst && !(settings.worldGroupsFirst && groups.length)) return entries;
  const byUid = new Map(entries.map(entry => [String(entry.uid), entry]));
  const disabled = new Set(entries.filter(entry => entry.disable).map(entry => String(entry.uid)));
  return prioritizeWorldEntries([...byUid.keys()], groups, disabled, settings).map(uid => byUid.get(uid));
}

// Pagination.js keeps its full, filtered data source private. Capture only the
// world editor's array, after native sorting and before the first page is sliced.
export function watchWorldPages($, currentBook, hasGroups) {
  if (installed || typeof $.fn.pagination !== 'function') return;
  installed = true;
  void getWorldInfoModule().then(api => { worldApi = api; }).catch(() => {});
  $.fn.pagination = new Proxy($.fn.pagination, {
    apply(target, self, args) {
      const [options] = args;
      if (self?.[0]?.id !== 'world_info_pagination' || typeof options?.dataSource !== 'function') {
        return Reflect.apply(target, self, args);
      }
      const name = currentBook();
      let source;
      const wrapped = { ...options, dataSource(done) {
        return options.dataSource(entries => {
          const data = hasGroups() && worldApi?.worldInfoCache instanceof Map
            ? Map.prototype.get.call(worldApi.worldInfoCache, name) : null;
          const groups = data?.extensions?.presetTransfer?.worldbookEntryGrouping;
          // Legacy range groups must be resolved against the unmodified page.
          const legacy = Array.isArray(groups) && groups.some(g => !Array.isArray(g?.memberUids));
          const resolved = !legacy && groups?.length && data.entries ? readEntryGroups(data) : [];
          const ordered = legacy ? entries : sortedEntries(entries, resolved, sortSettings());
          source = { name, native: entries, ordered: ordered.slice() };
          done(source.ordered);
        });
      } };
      const result = Reflect.apply(target, self, [wrapped, ...args.slice(1)]);
      const model = self.data('pagination')?.model;
      if (model && source) sources.set(model, source);
      return result;
    },
  });
}

export function worldPageOrder($pager, name, groups, settings, rows) {
  const { model, currentPageData } = $pager.data('pagination') ?? {};
  const source = sources.get(model);
  let page = currentPageData;
  if (source?.name === name && Array.isArray(page)) {
    source.hasGroups = groups.some(group => group.memberUids.length);
    const ordered = sortedEntries(source.native, groups, settings);
    const start = (model.pageNumber - 1) * model.pageSize;
    const next = ordered.slice(start, start + model.pageSize);
    if (ordered.some((entry, index) => entry !== source.ordered[index])) {
      ordered.forEach((entry, index) => { source.ordered[index] = entry; });
      const visible = new Set(page);
      if (next.some(entry => !visible.has(entry))) {
        $pager.pagination('refresh');
        return null;
      }
    }
    page = next;
    if ((settings.worldGroupsFirst || settings.worldEnabledFirst) && next.length === rows.size &&
        next.every(entry => rows.has(String(entry.uid)))) return next.map(entry => String(entry.uid));
  }
  const native = page?.map(entry => String(entry.uid));
  const uids = native?.length === rows.size && native.every(uid => rows.has(uid)) ? native : [...rows.keys()];
  const disabled = new Set(uids.filter(uid => rows.get(uid).classList.contains('disabledWIEntry')));
  return prioritizeWorldEntries(uids, groups, disabled, settings);
}

// Native drag saves a consecutive range starting at the first visible index.
// With priorities, that range can belong to entries on other pages. Reuse
// only the original slots of the rows that can move relative to one another.
export function worldDragChanges(entries, visibleOrder) {
  const rank = new Map(visibleOrder.map((uid, index) => [uid, index]));
  const slots = entries.filter(entry => rank.has(String(entry.uid)));
  if (slots.length !== rank.size) return [];
  const desired = slots.slice().sort((a, b) => rank.get(String(a.uid)) - rank.get(String(b.uid)));
  return desired.flatMap((entry, i) => entry === slots[i] ? [] : [{ entry, index: slots[i].displayIndex ?? slots[i].uid }]);
}

const mounted = new WeakSet();
export function mountWorldDragOrder($list, $pager, name, getUid, readLive, refresh) {
  const sortable = $list.sortable?.('instance');
  const original = sortable?.options.stop;
  if (!original || mounted.has(sortable)) return;
  mounted.add(sortable);
  sortable.option('stop', function (event, ui) {
    const { worldGroupsFirst, worldEnabledFirst } = sortSettings();
    const row = ui?.item?.[0];
    const { model, currentPageData } = $pager.data('pagination') ?? {};
    const source = sources.get(model);
    const entries = source?.name === name ? source.native : currentPageData;
    const grouped = worldGroupsFirst && (source?.hasGroups || $list.find('.world_entry[data-pt-wi-group]').length);
    if (!row || !entries || !worldApi || (!worldEnabledFirst && !grouped)) {
      const result = original.call(this, event, ui);
      entries?.sort((a, b) => a.displayIndex - b.displayIndex);
      refresh();
      return result;
    }
    const peers = Array.from($list[0].children).filter(item => item.matches('.world_entry') &&
      item.dataset.ptWiGroup === row.dataset.ptWiGroup &&
      (!worldEnabledFirst || item.classList.contains('disabledWIEntry') === row.classList.contains('disabledWIEntry')));
    const changes = worldDragChanges(entries, peers.map(getUid));
    try {
      if (!changes.length) return;
      const data = readLive(name, row, worldApi.worldInfoCache);
      if (!data || changes.some(({ entry }) => data.entries[entry.uid] !== entry)) throw new Error('世界书已变更，请刷新后重试');
      for (const { entry, index } of changes) {
        entry.displayIndex = index;
        worldApi.setWIOriginalDataValue(data, entry.uid, 'extensions.display_index', index);
      }
      entries.sort((a, b) => a.displayIndex - b.displayIndex);
      return worldApi.saveWorldInfo(name, data);
    } catch (error) {
      globalThis.toastr?.error?.(error.message);
    } finally {
      refresh();
    }
  });
}
