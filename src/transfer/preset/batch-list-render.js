import { escapeAttr, escapeHtml } from '../core/utils.js';

export function renderPresetListParts(presetNames, disabled) {
  return presetNames.map(name => `
    <label class="preset-item pt-wb-item">
      <input type="checkbox" value="${escapeAttr(name)}" ${disabled.has(name) ? 'disabled' : ''}>
      <span class="preset-name">${escapeHtml(name)}</span>
      ${disabled.has(name) ? '<span class="current-badge">当前使用</span>' : ''}
    </label>
  `);
}
