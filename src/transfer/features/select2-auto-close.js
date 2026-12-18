import { getJQuery } from '../core/utils.js';

const containers = new Map();
const active = new WeakMap();

function trackOpenSelect(event) {
  const select = event.target;
  const $select = getJQuery()(select);
  // The global world selector may be inside both WIMultiSelector and world_popup.
  let drawer;
  for (let node = select.parentElement; node; node = node.parentElement) {
    if (containers.has(node.id)) drawer = node;
  }
  if (!drawer) return;

  // Attach only while a dropdown is open. Select2 can destroy an open control
  // without emitting close, so retire any previous binding when reopening.
  active.get(drawer)?.abort();
  const controller = new AbortController();
  active.set(drawer, controller);
  const close = () => controller.abort();
  $select.one('select2:close.pt-autoclose', close);
  controller.signal.addEventListener('abort', () => {
    $select.off('select2:close.pt-autoclose', close);
    active.delete(drawer);
  }, { once: true });
  const requiredClass = containers.get(drawer.id);
  const onScroll = ({ target }) => {
    if (!drawer.contains(select) || !$select.data('select2')?.isOpen?.()) return close();
    if (requiredClass && !drawer.classList.contains(requiredClass)) return;
    if (!target.closest?.('.select2-container, .select2-dropdown')) $select.select2('close');
  };
  const options = { capture: true, passive: true, signal: controller.signal };
  for (const type of ['wheel', 'touchmove', 'scroll']) drawer.addEventListener(type, onScroll, options);
}

export function bindSelect2AutoClose(containerId, { requiredClass } = {}) {
  if (typeof document === 'undefined' || containers.has(containerId)) return;
  if (!containers.size) getJQuery()(document).on('select2:open.pt-autoclose', 'select', trackOpenSelect);
  containers.set(containerId, requiredClass);
}
