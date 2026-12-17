import { promptSnapshot } from '../../../modules/preset-state.js';
import { syncNativePromptManagerIfActive } from '../preset/native-sync.js';

// Edit an isolated draft. getCompletionPresetByName returns TT's live cache.
export function getTransferPresetDraft(manager, name) {
  const preset = manager.getSelectedPresetName?.() === name
    ? promptSnapshot(manager, name)
    : structuredClone(manager.getCompletionPresetByName(name));
  if (!Array.isArray(preset?.prompts)) throw new Error('无法获取预设条目，请重新加载预设');
  return preset;
}

async function saveEntryChanges(apiInfo, presetName, originalEntry, updatedEntry) {
  try {
    const presetData = getTransferPresetDraft(apiInfo.presetManager, presetName);
    const matches = presetData.prompts.filter(p => p && (originalEntry.identifier
      ? p.identifier === originalEntry.identifier
      : p.name === originalEntry.name));
    if (!matches.length) {
      throw new Error(`未找到条目 "${originalEntry.name}"`);
    }
    if (matches.length !== 1) throw new Error('无法唯一确定要编辑的条目，请刷新后重试');
    const [existingPrompt] = matches;

    if (updatedEntry.name && updatedEntry.name !== existingPrompt.name && presetData.prompts.some(p => p?.name === updatedEntry.name)) {
      throw new Error(`条目名称 "${updatedEntry.name}" 已存在`);
    }

    for (const field of ['name', 'role', 'content', 'injection_depth', 'injection_position', 'injection_order', 'injection_trigger']) {
      if (Object.hasOwn(updatedEntry, field)) existingPrompt[field] = updatedEntry[field];
    }

    // 保存预设
    await apiInfo.presetManager.savePreset(presetName, presetData, { skipUpdate: true });
    await syncNativePromptManagerIfActive(apiInfo, presetName, presetData);
    console.log(`条目 "${originalEntry.name}" 已更新为 "${updatedEntry.name}"`);
  } catch (error) {
    console.error('保存条目更改失败:', error);
    throw error;
  }
}


export {
  saveEntryChanges
};
