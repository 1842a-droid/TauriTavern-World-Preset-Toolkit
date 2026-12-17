export function element(tag, properties = {}, ...children) {
    const node = Object.assign(document.createElement(tag), properties);
    node.append(...children);
    return node;
}

export function button(label, action, title = label) {
    const control = element('button', { type: 'button', className: 'menu_button wpt-button', textContent: label, title });
    control.addEventListener('click', async () => {
        // Actions such as pagination and "select all" own the final disabled state.
        // A busy flag blocks repeat clicks without moving keyboard focus.
        if (control.disabled || control.hasAttribute('aria-busy')) return;
        control.setAttribute('aria-busy', 'true');
        try {
            const result = action(control);
            if (typeof result?.then === 'function') await result;
        } catch (error) {
            notify(error?.message || String(error), 'error');
            console.error('[世界书与预设工具箱]', error);
        } finally {
            control.removeAttribute('aria-busy');
        }
    });
    return control;
}

export function notify(message, type = 'success') {
    globalThis.toastr?.[type]?.(message, '世界书与预设工具箱', { escapeHtml: true });
}

export function setting(settings, key, label, change, values = null) {
    let control;
    if (values) {
        control = select(values, settings[key]);
    } else if (typeof settings[key] === 'number') {
        control = element('input', { type: 'number', inputMode: 'numeric', min: 1, max: 1000, className: 'text_pole', value: settings[key] });
    } else {
        control = element('input', { type: 'checkbox', checked: Boolean(settings[key]) });
    }
    control.addEventListener('change', () => {
        if (control.type === 'checkbox') settings[key] = control.checked;
        else if (control.type === 'number') {
            if (!control.checkValidity() || !control.value) {
                control.value = settings[key];
                notify(`「${label}」请填写 ${control.min} 到 ${control.max} 的整数，已保留原值。`, 'warning');
                return;
            }
            settings[key] = control.valueAsNumber;
        } else settings[key] = control.value;
        change();
    });
    return element('label', { className: values || control.type === 'number' ? 'wpt-field' : 'wpt-check' }, control, element('span', { textContent: label }));
}

export function select(values, selected) {
    const control = element('select', { className: 'text_pole' });
    for (const [value, name] of values) control.add(element('option', { value, textContent: name }));
    control.value = selected;
    return control;
}

export function section(title, ...content) {
    return element('details', { className: 'wpt-section', open: true },
        element('summary', { textContent: title }), element('div', { className: 'wpt-section-body' }, ...content));
}

export function text(value) {
    return element('p', { className: 'wpt-hint', textContent: value });
}

export function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
}
