import { isPresetReady } from '../../../modules/preset-state.js';

// Native preset scripts are separate from the transfer tool's global ID
// bindings. Keep even disabled scripts and never grant execution on import.
export function normalizePresetScripts(preset) {
  if (!preset || typeof preset !== 'object') return;
  const extensions = preset.extensions;
  if (Array.isArray(extensions?.regex_scripts)) return;
  const legacy = [extensions?.regexScripts, preset.regex_scripts, preset.regexScripts]
    .find(value => Array.isArray(value) && value.length && value.every(script =>
      typeof script?.scriptName === 'string' && typeof script.findRegex === 'string'));
  if (legacy) preset.extensions = { ...extensions, regex_scripts: structuredClone(legacy) };
}

export function getEmbeddedScripts(manager, name) {
  if (!manager || !name) return [];
  const live = isPresetReady(manager, name) ? manager.getPresetList()?.settings : null;
  const scripts = live?.extensions?.regex_scripts ?? manager.getCompletionPresetByName(name)?.extensions?.regex_scripts;
  return Array.isArray(scripts) ? scripts.filter(script => script && typeof script === 'object') : [];
}
