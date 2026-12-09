const footers = new WeakMap();

// Keep TT's live controls, editor bindings and drawer handler when the viewport changes.
export function layoutWorldCards(list, mobile) {
    for (const header of list.querySelectorAll('.world_entry > .world_entry_form > .inline-drawer > .inline-drawer-header')) {
        const saved = footers.get(header);
        if (!mobile && saved) {
            for (const [node, marker] of saved.controls) marker.replaceWith(node);
            saved.footer.remove();
            header.classList.remove('wpt-world-card');
            footers.delete(header);
        }
        if (!mobile || saved) continue;
        const thin = header.querySelector(':scope > .world_entry_thin_controls');
        const order = thin?.querySelector('[name="order"]')?.closest('.world_entry_form_control');
        const probability = thin?.querySelector('.probabilityContainer');
        const toggle = thin?.querySelector(':scope > .inline-drawer-toggle');
        if (!order || !probability || !toggle) continue;
        const footer = document.createElement('div');
        footer.className = 'wpt-world-footer';
        const actions = header.querySelectorAll(':scope > :is(.move_entry_button, .duplicate_entry_button, .delete_entry_button)');
        const controls = new Map();
        for (const node of [order, probability, ...actions, toggle]) {
            const marker = document.createComment('wpt-footer');
            node.before(marker);
            controls.set(node, marker);
            footer.append(node);
        }
        header.append(footer);
        header.classList.add('wpt-world-card');
        footers.set(header, { controls, footer });
    }
}
