import { hookPresetSaveToProtectExtensions, unhookPresetSaveToProtectExtensions } from '../features/entry-states.js';
import { ensureNativeEntryStatesPanelInjected, removeNativeEntryStatesPanel } from './native-entry-states-panel.js';

let nativePanelInjectTimer;

export function syncNativePanelsWithFeatureFlags(flags) {
  clearTimeout(nativePanelInjectTimer);
  if (!flags.entryStatesPanelEnabled) {
    removeNativeEntryStatesPanel();
    unhookPresetSaveToProtectExtensions();
    return;
  }

  let attempts = 0;
  const trySync = () => {
    const panelReady = ensureNativeEntryStatesPanelInjected();
    const saveReady = hookPresetSaveToProtectExtensions();
    if ((!panelReady || !saveReady) && ++attempts < 10) {
      nativePanelInjectTimer = setTimeout(trySync, 500);
    }
  };
  trySync();
}

export {
  ensureNativeEntryStatesPanelInjected,
  removeNativeEntryStatesPanel,
  updateNativeEntryStatesPanel,
  renderNativeEntryStatesContent,
  bindNativeEntryStatesPanelEvents,
  bindNativeEntryStatesMainPanelEvents,
} from './native-entry-states-panel.js';
