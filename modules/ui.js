export function element(tag, properties = {}, ...children) {
    const node = Object.assign(document.createElement(tag), properties);
    node.append(...children);
    return node;
}

export function button(label, action, title = label) {
    const control = element('button', { type: 'button', className: 'menu_button wpt-button', textContent: label, title });
    control.addEventListener('click', async () => {
        if (control.disabled) return;
        control.disabled = true;
        try {
            await action(control);
        } catch (error) {
            notify(error.message || String(error), 'error');
            console.error('[世界书与预设工具箱]', error);
        } finally {
            control.disabled = false;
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
        control = element('input', { type: 'number', min: 1, max: 1000, className: 'text_pole', value: settings[key] });
    } else {
        control = element('input', { type: 'checkbox', checked: Boolean(settings[key]) });
    }
    control.addEventListener('change', () => {
        if (control.type === 'checkbox') settings[key] = control.checked;
        else if (control.type === 'number') {
            if (!control.checkValidity() || !control.value) {
                control.value = settings[key];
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
