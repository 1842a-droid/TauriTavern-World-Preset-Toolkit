const bindings = new WeakMap();
const events = '.wptManualSearch';

// Select2 focuses the search on open, again on a timer, and on multiselect close.
// Keep the mobile keyboard suppressed before those callbacks run.
export function installManualSelect2Search($select) {
  const select = $select[0];
  const widget = $select.data('select2');
  const field = (select.multiple ? widget?.selection?.$search : widget?.dropdown?.$search)?.[0];
  if (!field || bindings.get(select)?.field === field) return;
  uninstallManualSelect2Search($select);

  const mobile = window.matchMedia('(pointer: coarse), (max-width: 768px)');
  const originalMode = field.getAttribute('inputmode');
  const originalReadOnly = field.readOnly;
  let locked = false;
  function unlock() {
    if (!locked) return;
    locked = false;
    field.readOnly = originalReadOnly;
    if (originalMode === null) field.removeAttribute('inputmode');
    else field.setAttribute('inputmode', originalMode);
  }
  function lock() {
    if (!mobile.matches) return unlock();
    locked = true;
    field.readOnly = true;
    field.setAttribute('inputmode', 'none');
  }
  function activate(event) {
    if (!locked || !event.isTrusted || !widget.isOpen()) return;
    unlock();
    // Refocus inside the user gesture when Select2 previously focused it read-only.
    if (event.type === 'pointerdown' && field.ownerDocument.activeElement === field) {
      field.blur();
      field.focus({ preventScroll: true });
    }
  }
  function onKeydown(event) {
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) activate(event);
  }
  field.addEventListener('pointerdown', activate);
  field.addEventListener('keydown', onKeydown);
  mobile.addEventListener('change', lock);
  $select.on('select2:opening' + events + ' select2:closing' + events, lock);
  lock();
  bindings.set(select, { field, dispose() {
    field.removeEventListener('pointerdown', activate);
    field.removeEventListener('keydown', onKeydown);
    mobile.removeEventListener('change', lock);
    unlock();
  } });
}

export function uninstallManualSelect2Search($select) {
  bindings.get($select[0])?.dispose();
  bindings.delete($select[0]);
  $select.off(events);
}
