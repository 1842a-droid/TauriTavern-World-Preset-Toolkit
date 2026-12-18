import { createEventApi } from './event-api.js';
import { createPresetApi } from './preset-api.js';

// Unified API surface used by Preset Transfer.
// Implementation is strictly based on SillyTavern's native frontend APIs.
const PT = (() => {
  const presetApi = createPresetApi();
  const eventApi = createEventApi();

  const api = {
    ...presetApi,
    ...eventApi,
  };

  return { API: api };
})();

export { PT };
