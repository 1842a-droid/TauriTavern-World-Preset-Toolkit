import { escapeAttr, getCurrentApiInfo, getJQuery, getParentWindow } from '../core/utils.js';
import { notify as notifyModule } from '../core/notify.js';
import { PT } from '../core/api-compat.js';
import { duplicatePresetEntries } from '../operations/copy-move.js';
import { syncNativePromptManagerIfActive } from '../preset/native-sync.js';
import { CommonStyles } from '../styles/common-styles.js';

const MORE_BUTTON_SELECTOR = '.pt-entry-more-btn';
const MENU_SELECTOR = '.pt-entry-more-menu';
const EVENT_NAMESPACE = '.pt-entry-more-btn';

let eventsBound = false;
let listObserver;
let decorateFrame = 0;
let nativeEntryMoreEnabled = false;

function getParentDocument() {
  return getParentWindow().document;
}

function notify(type, message) {
  notifyModule[type]?.(message);
}

function closeEntryMoreMenu() {
  const $ = getJQuery();
  $(MENU_SELECTOR).remove();
  $(MORE_BUTTON_SELECTOR).removeClass('is-open');
}

function stopEvent(event) {
  event.preventDefault();
  event.stopPropagation();
}

function stopEventPropagation(event) {
  event.stopPropagation();
}

function findPanelContainer(target) {
  const $ = getJQuery();
  const $target = $(target);
  return $target.closest('.range-block');
}

function resolveCurrentPresetName() {
  try {
    return PT.API.getLoadedPresetName?.() ?? null;
  } catch {
    return null;
  }
}

function createMoreButtonHtml(identifier) {
  return `
    <span
      class="pt-entry-more-btn fa-solid fa-ellipsis fa-xs"
      role="button"
      tabindex="0"
      title="\u66f4\u591a\u64cd\u4f5c"
      aria-label="\u66f4\u591a\u64cd\u4f5c"
      data-pt-identifier="${escapeAttr(identifier)}">
    </span>
  `;
}

function positionEntryMoreMenu(menuElement, buttonElement) {
  const parentWindow = getParentWindow();
  const buttonRect = buttonElement.getBoundingClientRect();
  const menuRect = menuElement.getBoundingClientRect();

  const preferredLeft = buttonRect.right - menuRect.width;
  const preferredTop = buttonRect.bottom + 6;
  const maxLeft = parentWindow.innerWidth - menuRect.width - 8;
  const maxTop = parentWindow.innerHeight - menuRect.height - 8;

  menuElement.style.left = `${Math.max(8, Math.min(preferredLeft, maxLeft))}px`;
  menuElement.style.top = `${Math.max(8, Math.min(preferredTop, maxTop))}px`;
}

async function refreshNativePromptManager() {
  try {
    const mod = await import('/scripts/openai.js');
    mod.promptManager?.render?.(false);
  } catch (error) {
    console.warn('[EntryMoreBtn] Failed to refresh Prompt Manager:', error);
  }
}

async function handleDuplicateEntry(identifier) {
  const apiInfo = getCurrentApiInfo();
  if (!apiInfo) {
    throw new Error('\u65e0\u6cd5\u8bbf\u95ee\u5f53\u524d\u9884\u8bbe\u7ba1\u7406\u5668\u3002');
  }

  const presetName = resolveCurrentPresetName();
  if (!presetName) {
    throw new Error('\u65e0\u6cd5\u786e\u5b9a\u5f53\u524d\u6fc0\u6d3b\u7684\u9884\u8bbe\u3002');
  }

  const { getPresetDataFromManager } = await import('../preset/preset-manager.js');
  const presetData = getPresetDataFromManager(apiInfo, presetName);
  const entry = presetData?.prompts?.find((prompt) => prompt?.identifier === identifier);

  if (!entry) {
    throw new Error('\u627e\u4e0d\u5230\u9009\u4e2d\u7684\u6761\u76ee\u3002');
  }

  await duplicatePresetEntries(apiInfo, presetName, [entry], { refreshDisplay: false });
  await refreshNativePromptManager();
  notify('success', `\u5df2\u590d\u5236\u6761\u76ee\uff1a${entry.name ?? identifier}`);
}

async function handleBeautifyEntry(identifier) {
  const apiInfo = getCurrentApiInfo();
  if (!apiInfo) {
    throw new Error('\u65e0\u6cd5\u8bbf\u95ee\u5f53\u524d\u9884\u8bbe\u7ba1\u7406\u5668\u3002');
  }

  const { openBeautifyModal } = await import('./entry-beautify-modal.js');
  await openBeautifyModal(identifier, apiInfo);
}

async function handleDeleteEntry(identifier) {
  const apiInfo = getCurrentApiInfo();
  if (!apiInfo) {
    throw new Error('\u65e0\u6cd5\u8bbf\u95ee\u5f53\u524d\u9884\u8bbe\u7ba1\u7406\u5668\u3002');
  }

  const presetName = resolveCurrentPresetName();
  if (!presetName) {
    throw new Error('\u65e0\u6cd5\u786e\u5b9a\u5f53\u524d\u6fc0\u6d3b\u7684\u9884\u8bbe\u3002');
  }

  const { getPresetDataFromManager } = await import('../preset/preset-manager.js');
  const presetData = getPresetDataFromManager(apiInfo, presetName);
  const entry = presetData?.prompts?.find((prompt) => prompt?.identifier === identifier);

  if (!entry) {
    throw new Error('\u627e\u4e0d\u5230\u9009\u4e2d\u7684\u6761\u76ee\u3002');
  }

  if (entry.system_prompt) {
    throw new Error('\u7cfb\u7edf\u63d0\u793a\u8bcd\u6761\u76ee\u4e0d\u5141\u8bb8\u5220\u9664\u3002');
  }

  const entryName = entry.name || identifier;
  const parentWindow = getParentWindow();
  const confirmed =
    typeof parentWindow.confirm === 'function'
      ? parentWindow.confirm(`\u786e\u5b9a\u8981\u5f7b\u5e95\u5220\u9664\u6761\u76ee "${entryName}" \u5417\uff1f\n\n\u6b64\u64cd\u4f5c\u5c06\u4ece\u5f53\u524d\u9884\u8bbe\u4e2d\u5b8c\u5168\u5220\u9664\u8be5\u6761\u76ee\uff08\u5305\u62ec\u63d0\u793a\u8bcd\u5185\u5bb9\u548c\u6392\u5e8f\u5217\u8868\uff09\uff0c\u4e0d\u53ef\u64a4\u9500\u3002`)
      : true;

  if (!confirmed) return;

  if (Array.isArray(presetData.prompts)) {
    presetData.prompts = presetData.prompts.filter((p) => p && p.identifier !== identifier);
  }

  if (Array.isArray(presetData.prompt_order)) {
    for (const item of presetData.prompt_order) {
      if (Array.isArray(item?.order)) {
        item.order = item.order.filter((o) => o && o.identifier !== identifier);
      }
    }
    if (presetData.prompt_order.some((item) => item && typeof item.identifier === 'string' && !item.order)) {
      presetData.prompt_order = presetData.prompt_order.filter((o) => o && o.identifier !== identifier);
    }
  }

  try {
    const mod = await import('/scripts/openai.js');
    if (mod.promptManager?.serviceSettings) {
      if (Array.isArray(mod.promptManager.serviceSettings.prompts)) {
        mod.promptManager.serviceSettings.prompts = mod.promptManager.serviceSettings.prompts.filter(
          (p) => p && p.identifier !== identifier,
        );
      }
      if (Array.isArray(mod.promptManager.serviceSettings.prompt_order)) {
        for (const item of mod.promptManager.serviceSettings.prompt_order) {
          if (Array.isArray(item?.order)) {
            item.order = item.order.filter((o) => o && o.identifier !== identifier);
          }
        }
        if (mod.promptManager.serviceSettings.prompt_order.some((item) => item && typeof item.identifier === 'string' && !item.order)) {
          mod.promptManager.serviceSettings.prompt_order = mod.promptManager.serviceSettings.prompt_order.filter(
            (o) => o && o.identifier !== identifier,
          );
        }
      }
    }
  } catch {
  }

  await apiInfo.presetManager.savePreset(presetName, presetData, { skipUpdate: true });
  await syncNativePromptManagerIfActive(apiInfo, presetName, presetData);
  await refreshNativePromptManager();


  const $ = getJQuery();
  if ($('#preset-transfer-modal').is(':visible')) {
    try {
      const { loadAndDisplayEntries } = await import('../display/entry-display.js');
      loadAndDisplayEntries?.(apiInfo);
    } catch {
    }
  }

  notify('success', `\u5df2\u5f7b\u5e95\u5220\u9664\u6761\u76ee\uff1a${entryName}`);
}

function showEntryMoreMenu(buttonElement, identifier) {
  const $ = getJQuery();
  const vars = CommonStyles.getVars();
  const existingMenu = $(MENU_SELECTOR);
  const isSameButtonOpen =
    existingMenu.length &&
    existingMenu.attr('data-pt-identifier') === identifier &&
    $(buttonElement).hasClass('is-open');

  closeEntryMoreMenu();
  if (isSameButtonOpen) return;

  const menu = $(`
    <div
      class="pt-entry-more-menu"
      data-pt-identifier="${escapeAttr(identifier)}"
      style="
        --pt-theme-font-size: ${vars.themeFontSize};
        --pt-entry-more-text: ${vars.textColor};
      ">
      <button type="button" class="pt-entry-more-action" data-pt-action="duplicate">
        \u590d\u5236\u6761\u76ee
      </button>
      <button type="button" class="pt-entry-more-action" data-pt-action="beautify">
        \u7f8e\u5316\u6b63\u5219
      </button>
      <button type="button" class="pt-entry-more-action" data-pt-action="delete">
        \u5220\u9664\u6761\u76ee
      </button>
    </div>
  `);

  menu.on('pointerdown mousedown click', stopEventPropagation);

  menu.on('click', '.pt-entry-more-action', async (event) => {
    stopEvent(event);

    const action = String(event.currentTarget.dataset.ptAction ?? '').trim();
    closeEntryMoreMenu();

    try {
      if (action === 'duplicate') {
        await handleDuplicateEntry(identifier);
        return;
      }

      if (action === 'beautify') {
        await handleBeautifyEntry(identifier);
        return;
      }

      if (action === 'delete') {
        await handleDeleteEntry(identifier);
        return;
      }
    } catch (error) {
      console.error(`[EntryMoreBtn] Failed to run "${action}" action:`, error);
      notify('error', `\u64cd\u4f5c\u5931\u8d25\uff1a${error.message}`);
    }
  });

  const $panelContainer = findPanelContainer(buttonElement);
  ($panelContainer.length ? $panelContainer : $(getParentDocument().body)).append(menu);
  positionEntryMoreMenu(menu[0], buttonElement);
  $(buttonElement).addClass('is-open');
}

function handleMoreButtonClick(event) {
  stopEvent(event);

  const buttonElement = event.currentTarget;
  const identifier = String(buttonElement.getAttribute('data-pt-identifier') ?? '').trim();
  if (!identifier) return;

  showEntryMoreMenu(buttonElement, identifier);
}

function handleMoreButtonKeydown(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  stopEvent(event);
  handleMoreButtonClick(event);
}

function bindEntryMoreButtonEvents(promptManagerList) {
  Array.from(promptManagerList.querySelectorAll(MORE_BUTTON_SELECTOR)).forEach((el) => {
    el.addEventListener('pointerdown', stopEventPropagation);
    el.addEventListener('mousedown', stopEventPropagation);
    el.addEventListener('click', handleMoreButtonClick);
    el.addEventListener('keydown', handleMoreButtonKeydown);
  });
}

function bindDocumentEvents() {
  if (eventsBound) return;

  const $ = getJQuery();
  const parentDocument = getParentDocument();
  const parentWindow = getParentWindow();
  const $document = $(parentDocument);

  $document
    .off(`mousedown${EVENT_NAMESPACE}`)
    .on(`mousedown${EVENT_NAMESPACE}`, (event) => {
      if (!$(event.target).closest(`${MENU_SELECTOR}, ${MORE_BUTTON_SELECTOR}`).length) {
        closeEntryMoreMenu();
      }
    });

  $document
    .off(`keydown${EVENT_NAMESPACE}`)
    .on(`keydown${EVENT_NAMESPACE}`, (event) => {
      if (event.key === 'Escape') {
        closeEntryMoreMenu();
      }
    });

  parentWindow.removeEventListener('resize', closeEntryMoreMenu);
  parentWindow.addEventListener('resize', closeEntryMoreMenu, { passive: true });

  eventsBound = true;
}

function decorateNativeRows() {
  if (!nativeEntryMoreEnabled) return;
  const list = getParentDocument().querySelector('#completion_prompt_manager ul#completion_prompt_manager_list:not(.wpt-duplicate-list)');
  if (!list) return;
  if (list.closest('.bai-bai-preset-vue-list-host') || list.classList.contains('wpt-group-view')) {
    list.querySelectorAll(MORE_BUTTON_SELECTOR).forEach(button => button.remove());
    return;
  }
  const $ = getJQuery();
  for (const row of list.querySelectorAll(':scope > li[data-pm-identifier]')) {
    const controls = row.querySelector('.prompt_manager_prompt_controls');
    if (!controls?.querySelector('.prompt-manager-edit-action') || controls.querySelector(MORE_BUTTON_SELECTOR)) continue;
    const [button] = $(createMoreButtonHtml(row.dataset.pmIdentifier));
    controls.prepend(button);
    bindEntryMoreButtonEvents(controls);
  }
}

function scheduleDecorate() {
  if (decorateFrame) return;
  decorateFrame = requestAnimationFrame(() => {
    decorateFrame = 0;
    decorateNativeRows();
  });
}

function initNativeEntryMoreBtns() {
  nativeEntryMoreEnabled = true;
  bindDocumentEvents();
  if (!listObserver) {
    listObserver = new MutationObserver(records => {
      if (records.some(record => record.target.closest?.('#completion_prompt_manager'))) scheduleDecorate();
    });
    listObserver.observe(getParentDocument().body, { childList: true, subtree: true });
    getParentDocument().addEventListener('wpt-preset-layout', scheduleDecorate);
  }
  scheduleDecorate();
}

function destroyNativeEntryMoreBtns() {
  const $ = getJQuery();
  const parentDocument = getParentDocument();
  const parentWindow = getParentWindow();

  nativeEntryMoreEnabled = false;

  if (eventsBound) {
    $(parentDocument).off(EVENT_NAMESPACE);
    parentWindow.removeEventListener('resize', closeEntryMoreMenu);
    eventsBound = false;
  }

  listObserver?.disconnect();
  listObserver = null;
  parentDocument.removeEventListener('wpt-preset-layout', scheduleDecorate);
  closeEntryMoreMenu();
  $(MORE_BUTTON_SELECTOR).remove();
}

export {
  initNativeEntryMoreBtns,
  destroyNativeEntryMoreBtns,
  closeEntryMoreMenu,
};
