import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching } from '@codemirror/language';

const marker = '#completion_prompt_manager_popup_entry_form_save';

export function enhance(textarea) {
    const popup = textarea.closest('#completion_prompt_manager_popup');
    if (!popup) return () => {};
    const holder = document.createElement('div');
    holder.className = 'wpt-editor';
    const switcher = document.createElement('button');
    switcher.type = 'button';
    switcher.className = 'menu_button';
    switcher.textContent = '切换原始编辑器';
    const previousTab = textarea.getAttribute('tabindex');
    textarea.after(switcher, holder);
    let on = true;
    let fromHost = false;
    const state = EditorState.create({
        doc: textarea.value,
        extensions: [
            keymap.of([...defaultKeymap, ...historyKeymap]),
            lineNumbers(), history(), highlightActiveLine(), bracketMatching(), EditorView.lineWrapping,
            EditorView.contentAttributes.of({ 'aria-label': '条目正文' }),
            EditorView.theme({
                '&': { color: 'inherit' },
                '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#8882' },
                '.cm-cursor': { borderLeftColor: 'currentColor' },
            }),
            EditorView.updateListener.of(update => {
                if (update.docChanged && !fromHost) {
                    textarea.value = update.state.doc.toString();
                    textarea.dispatchEvent(new Event('input', { bubbles: true }));
                }
            }),
        ],
    });
    const view = new EditorView({ state, parent: holder });

    function pull() {
        const value = textarea.value;
        if (view.state.doc.toString() === value) return;
        fromHost = true;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
        fromHost = false;
    }

    function switchEditor() {
        const nativeEditor = textarea.parentElement?.querySelector('.tt-codemirror-editor');
        const usable = !nativeEditor && !textarea.disabled && !textarea.readOnly;
        textarea.classList.toggle('wpt-hidden', on && usable);
        holder.hidden = !on || !usable;
        switcher.hidden = !usable;
        switcher.textContent = on ? '切换原始编辑器' : '使用 CodeMirror';
        pull();
    }
    switcher.addEventListener('click', () => {
        on = !on;
        switchEditor();
        if (on) view.focus();
        else textarea.focus();
    });
    textarea.addEventListener('input', pull);
    const observer = new MutationObserver(switchEditor);
    observer.observe(popup, { attributes: true, attributeFilter: ['class'] });
    observer.observe(textarea, { attributes: true, attributeFilter: ['disabled', 'readonly'] });
    observer.observe(textarea.parentElement, { childList: true });
    const save = popup.querySelector(marker);
    if (save) observer.observe(save, { attributes: true, attributeFilter: ['data-pm-prompt'] });
    switchEditor();

    return () => {
        observer.disconnect();
        textarea.removeEventListener('input', pull);
        textarea.classList.remove('wpt-hidden');
        if (previousTab === null) textarea.removeAttribute('tabindex');
        else textarea.setAttribute('tabindex', previousTab);
        view.destroy();
        holder.remove();
        switcher.remove();
    };
}
