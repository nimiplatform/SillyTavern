/** Identity-owned UI choices. PC cookies, saved chats and AI workflows never live here. */
export class MobileWorkspaceState {
    constructor(identitySignal, openPicker) {
        this.identitySignal = identitySignal; this.openPicker = openPicker;
        this.listeners = new Set(); this.revision = 0; this.drafts = new Map(); this.readyInputs = new Set();
        identitySignal.addEventListener('abort', () => {
            this.binding = undefined; this.resume = undefined; this.choosing = undefined; this.selection = undefined;
            this.chatView = undefined; this.chatPartition = undefined;
            this.drafts.clear(); this.readyInputs.clear(); clearTimeout(this.timer); this.notify();
        }, { once: true });
    }
    subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
    getRevision = () => this.revision;
    notify() { this.revision++; for (const listener of this.listeners) listener(); }
    rememberSession(descriptor, signal) { if (!this.identitySignal.aborted && !signal.aborted) this.resume = descriptor; }
    clearSession() { this.resume = undefined; }
    bind(binding) {
        if (this.identitySignal.aborted || binding.signal.aborted) return;
        const partition = JSON.stringify([binding.target, binding.namespace]);
        if (this.chatPartition !== partition) this.chatView = undefined;
        this.chatPartition = partition;
        this.binding = binding; this.readyInputs.clear();
        binding.signal.addEventListener('abort', () => {
            if (this.binding !== binding) return;
            this.binding = undefined; this.readyInputs.clear();
            if (this.selection?.state === 'delivering') this.selection = { ...this.selection, state: 'unconfirmed' };
            this.notify();
        }, { once: true }); this.notify();
    }
    inputs(keys, view) {
        if (this.binding?.view !== view || this.binding.signal.aborted) return;
        if (keys.length === this.readyInputs.size && keys.every(key => this.readyInputs.has(key))) return;
        this.readyInputs = new Set(keys); this.notify();
    }
    draft(value, view) {
        if (this.binding?.view !== view || this.binding.signal.aborted || this.identitySignal.aborted) return;
        this.drafts.set(this.binding.namespace, structuredClone(value));
    }
    snapshot(namespace) { return structuredClone(this.drafts.get(namespace)); }
    chatSnapshot() { return structuredClone(this.chatView); }
    selectChat(value, view) {
        if (this.binding?.view !== view || this.binding.signal.aborted || this.identitySignal.aborted) return;
        this.chatView = value === null ? null : structuredClone(value);
    }
    choose(intent, view) {
        const binding = this.binding;
        if (!binding || binding.view !== view || binding.signal.aborted || this.identitySignal.aborted) throw new Error('Reconnect the original PC workspace before selecting a file.');
        if (this.selection) {
            if (this.selection.state !== 'selected' || this.selection.target !== binding.target || this.selection.namespace !== binding.namespace)
                throw new Error('Inspect the previous action and discard that selection before choosing another file.');
            // The user explicitly reopened an input. Retarget only the retained File,
            // never an old request, and still require a separate Continue action.
            this.selection = { ...this.selection, intent }; this.notify(); return;
        }
        this.choosing = { intent, target: binding.target, namespace: binding.namespace };
        this.openPicker(intent);
    }
    selected(files) {
        const choice = this.choosing; this.choosing = undefined;
        if (this.identitySignal.aborted || !choice || !files.length) return;
        this.selection = { ...choice, files, state: 'selected', id: crypto.randomUUID() }; this.notify();
    }
    canceled() { this.choosing = undefined; }
    canDeliver() {
        const selection = this.selection, binding = this.binding;
        return !!selection && selection.state === 'selected' && !this.identitySignal.aborted && !!binding && !binding.signal.aborted &&
            selection.target === binding.target && selection.namespace === binding.namespace && this.readyInputs.has(selection.intent.key);
    }
    deliver() {
        if (!this.canDeliver()) throw new Error('Reconnect the original PC/account and reopen the intended upload action.');
        const binding = this.binding, selection = this.selection;
        this.selection = { ...selection, state: 'delivering' }; this.notify();
        this.timer = setTimeout(() => {
            if (this.selection?.id !== selection.id || this.selection.state !== 'delivering') return;
            this.selection = { ...this.selection, state: 'unconfirmed' }; this.notify();
        }, 10000);
        Promise.resolve().then(() => binding.deliver(selection.intent.key, selection.files)).then(() => {
            if (this.identitySignal.aborted || this.binding !== binding || this.selection?.id !== selection.id) return;
            clearTimeout(this.timer); this.selection = undefined; this.notify();
        }, () => {
            if (this.identitySignal.aborted || this.binding !== binding || this.selection?.id !== selection.id) return;
            clearTimeout(this.timer); this.selection = { ...this.selection, state: 'unconfirmed' }; this.notify();
        });
    }
    discard() { if (this.selection?.state === 'delivering') return; this.selection = undefined; this.notify(); }
}
