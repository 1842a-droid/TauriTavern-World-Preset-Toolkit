import { loadTransferSettings, saveTransferSettings } from '../settings/settings-manager.js';
import { initNativeEntryMoreBtns, destroyNativeEntryMoreBtns } from '../ui/native-entry-more-btn.js';
import * as NativePanel from '../ui/native-panel.js';
import * as WorldbookEntryGroupingUI from '../ui/worldbook-entry-grouping-ui.js';
import * as WorldbookGrouping from './worldbook-grouping.js';
import * as ThemeGrouping from './theme-grouping.js';

export function getTransferToolFeatureFlags() {
  const settings = loadTransferSettings();
  return {
    entryStatesPanelEnabled: !!settings.entryStatesPanelEnabled,
    entryMoreBtnEnabled: settings.entryMoreBtnEnabled !== false,
    worldbookEntryGroupingEnabled: !!settings.worldbookEntryGroupingEnabled,
    worldbookGroupingEnabled: !!settings.worldbookGroupingEnabled,
    themeGroupingEnabled: !!settings.themeGroupingEnabled,
  };
}

export function setEntryStatesPanelEnabled(enabled) {
  const settings = loadTransferSettings();
  settings.entryStatesPanelEnabled = !!enabled;
  saveTransferSettings(settings);
}

export function setEntryMoreBtnEnabled(enabled) {
  const settings = loadTransferSettings();
  settings.entryMoreBtnEnabled = !!enabled;
  saveTransferSettings(settings);
}

export function setWorldbookEntryGroupingEnabled(enabled) {
  const settings = loadTransferSettings();
  settings.worldbookEntryGroupingEnabled = !!enabled;
  saveTransferSettings(settings);
}

export function setWorldbookGroupingEnabled(enabled) {
  const settings = loadTransferSettings();
  settings.worldbookGroupingEnabled = !!enabled;
  saveTransferSettings(settings);
}

export function setThemeGroupingEnabled(enabled) {
  const settings = loadTransferSettings();
  settings.themeGroupingEnabled = !!enabled;
  saveTransferSettings(settings);
}

export function applyTransferToolFeatureToggles() {
  const flags = getTransferToolFeatureFlags();

  // Native preset-side panels
  NativePanel.syncNativePanelsWithFeatureFlags?.(flags);

  // Worldbook entry grouping UI (World Info editor entries list)
  WorldbookEntryGroupingUI.initWorldbookEntryGroupingUi(flags.worldbookEntryGroupingEnabled);

  // Worldbook dropdown grouping (Worlds/Lorebooks panel)
  if (flags.worldbookGroupingEnabled) {
    WorldbookGrouping.initWorldbookGrouping?.();
  } else {
    WorldbookGrouping.destroyWorldbookGrouping?.();
  }

  // Theme grouping (UI themes dropdown)
  if (flags.themeGroupingEnabled) {
    ThemeGrouping.initThemeGrouping?.();
  } else {
    ThemeGrouping.destroyThemeGrouping?.();
  }

  // Entry more button
  if (flags.entryMoreBtnEnabled) {
    initNativeEntryMoreBtns();
  } else {
    destroyNativeEntryMoreBtns();
  }
}
