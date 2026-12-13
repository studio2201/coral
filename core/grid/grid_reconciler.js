// SPDX-License-Identifier: GPL-3.0-or-later
// Pure AppDisplay grid reconciliation, placeholder deduplication, and re-entrant redisplay runner.

import { resolve_page_capacity } from './auto_grouper.js';
import { MAX_COMPARISON_FOLDERS } from './grid_sorter.js';

export function dedupe_loaded_apps(raw_apps, placeholder) {
    const by_id = new Map();
    for (let i = 0; i < raw_apps.length; i += 1) {
        const icon = raw_apps[i];
        const id = icon?.id;
        if (!id) continue;
        const prev = by_id.get(id);
        if (!prev || (icon === placeholder && !prev._dragging) ||
            (prev === placeholder && icon._dragging === true)) {
            by_id.set(id, icon);
        }
    }
    return [...by_id.values()];
}

function remove_icon_safely(view, icon) {
    if (!icon || icon._dragging === true) return false;
    const pos = view._grid.getItemPosition(icon);
    if (!pos || pos[0] === -1) {
        if (view._items.get(icon.id) === icon) view._items.delete(icon.id);
        return false;
    }
    view._removeItem(icon);
    icon.destroy();
    return true;
}

export function reconcile_grid_diff(view, current_apps, new_apps) {
    const cur_by_id = new Map(current_apps.map((ic) => [ic.id, ic]));
    const new_by_id = new Map();
    const added_apps = new Set();
    for (let i = 0; i < new_apps.length; i += 1) {
        let icon = new_apps[i];
        const old = cur_by_id.get(icon.id);
        if (!old) {
            added_apps.add(icon);
        } else if (old !== icon) {
            if (old._dragging === true) {
                if (icon !== view._placeholder) icon.destroy();
                icon = old;
                new_apps[i] = old;
            } else {
                remove_icon_safely(view, old);
                added_apps.add(icon);
            }
        }
        new_by_id.set(icon.id, icon);
    }
    for (const icon of current_apps) {
        if (new_by_id.has(icon.id)) continue;
        if (icon._dragging === true) {
            new_apps.push(icon);
            new_by_id.set(icon.id, icon);
        } else {
            remove_icon_safely(view, icon);
        }
    }
    return added_apps;
}

export function handle_app_grid_open(state, app_display, settings, reorder_fn) {
    if (settings.reset_page_on_open()) app_display.goToPage(0, false);
    if (!state._dirty) return false;
    state._dirty = false;
    reorder_fn();
    return true;
}

function sync_folder_icons_state(view, settings, style_dialog) {
    if (!Array.isArray(view._folderIcons)) return;
    for (let i = 0; i < view._folderIcons.length; i += 1) {
        const f_icon = view._folderIcons[i];
        if (!f_icon?.view) continue;
        f_icon.view._redisplay();
        if (!f_icon.view.deletingFolder && typeof f_icon.view.getAllItems === 'function') {
            f_icon.visible = f_icon.view.getAllItems().length > 0;
            f_icon.icon?.update?.();
        }
        if (f_icon._dialog && style_dialog) style_dialog(f_icon._dialog, settings);
    }
}

export function run_coral_redisplay(
    view,
    settings,
    folder_settings = null,
    style_dialog = null,
    get_sort_ctx = null,
    sync_tints = null,
) {
    if (!view?._grid || view._coral_suppress_redisplay) return;
    if (view._coral_redisplaying) {
        view._coral_redisplay_pending = true;
        return;
    }
    view._coral_redisplaying = true;
    const raw_folders = folder_settings ? folder_settings.get_strv('folder-children') : [];
    view._coral_folder_set = new Set(raw_folders.slice(0, MAX_COMPARISON_FOLDERS));
    view._coral_sort_opts = {
        folder_pos: settings.folder_order_position(),
        reverse: settings.reverse_order(),
        sort_ctx: typeof get_sort_ctx === 'function' ? get_sort_ctx() : null,
    };
    try {
        sync_folder_icons_state(view, settings, style_dialog);
        const current_apps = view._orderedItems.slice();
        const new_apps = dedupe_loaded_apps(view._loadApps(), view._placeholder)
            .sort((a, b) => view._compareItems(a, b));
        if (typeof sync_tints === 'function') sync_tints(view, settings, false);
        const added_apps = reconcile_grid_diff(view, current_apps, new_apps);
        const cols = settings.grid_columns?.() ?? 0;
        const rows = settings.grid_rows?.() ?? 0;
        const items_per_page = (cols > 0 || rows > 0)
            ? resolve_page_capacity(settings.max_items_per_page(), cols, rows)
            : Math.max(1, view._grid.itemsPerPage || settings.max_items_per_page());
        for (let i = 0; i < new_apps.length; i += 1) {
            const icon = new_apps[i];
            const page = Math.floor(i / items_per_page);
            const position = i % items_per_page;
            if (added_apps.has(icon)) {
                view._addItem(icon, page, position);
            } else {
                const cur = view._grid.getItemPosition(icon);
                if (cur && cur[0] !== -1 && (cur[0] !== page || cur[1] !== position)) {
                    view._moveItem(icon, page, position);
                }
            }
        }
        view._orderedItems = new_apps;
        view.emit('view-loaded');
    } finally {
        const rerun = Boolean(view._coral_redisplay_pending);
        delete view._coral_sort_opts;
        delete view._coral_folder_set;
        delete view._coral_redisplay_pending;
        delete view._coral_redisplaying;
        if (rerun) view._redisplay();
    }
}
