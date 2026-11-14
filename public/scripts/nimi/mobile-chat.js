/** UI selection only. The original chat owners perform the existing read path. */
export function currentMobileChat(app, groups) {
    const file = app.getCurrentChatId();
    if (!file) return null;
    if (groups.selected_group) return { kind: 'group', id: groups.selected_group, file };
    const avatar = app.characters[app.this_chid]?.avatar;
    return avatar ? { kind: 'character', id: avatar, file } : null;
}

export async function restoreMobileChat(selection, app, groups, signal) {
    signal.throwIfAborted();
    if (!selection) return;
    if (selection.kind === 'character') {
        const id = app.characters.findIndex(character => character.avatar === selection.id);
        if (id < 0) throw new Error('The previously selected character is no longer available.');
        await app.selectCharacterById(id, { switchMenu: false, existingOnly: true, chatFileName: selection.file, signal });
    } else if (selection.kind === 'group') {
        await groups.openGroupById(selection.id, { existingOnly: true, chatId: selection.file, signal });
    } else {
        throw new Error('The previous chat selection is invalid.');
    }
    signal.throwIfAborted();
    const current = currentMobileChat(app, groups);
    if (!current || current.kind !== selection.kind || current.id !== selection.id || current.file !== selection.file) {
        throw new Error('The previously selected chat could not be restored.');
    }
}
