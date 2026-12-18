// SPDX-License-Identifier: GPL-3.0-or-later
// AppDisplay method overrides, InjectionManager patcher, and folder dialog style sync.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import * as AppDisplay from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import { apply_folder_dialog_style, clear_folder_dialog_style } from '../../core/ui/folder_style.js';
import { run_grid_redisplay } from '../../core/grid/grid_reconciler.js';
import { alphabetical_compare, compare_grid_items } from '../../core/grid/grid_sorter.js';
import { sync_folder_icon_tints } from './grid_density.js';

function with_bypassed_is_favorite(favs, fn) {
    if (!favs) return fn();
    const had_own = Object.prototype.hasOwnProperty.call(favs, 'isFavorite');
    const prev_desc = had_own ? Object.getOwnPropertyDescriptor(favs, 'isFavorite') : null;
    Object.defineProperty(favs, 'isFavorite', {
        value: () => false,
        writable: true,
        enumerable: false,
        configurable: true,
    });
    try {
        return fn();
    } finally {
        if (had_own) Object.defineProperty(favs, 'isFavorite', prev_desc);
        else delete favs.isFavorite;
    }
}

function compare_folder_items(item_a, item_b, reverse) {
    const cmp = compare_grid_items(item_a, item_b, 'alphabetical', [], reverse);
    return cmp !== 0 ? cmp : alphabetical_compare(item_a?.id, item_b?.id, reverse);
}

function build_compare_items_override(settings, folder_settings, get_sort_ctx = null) {
    return function grid_compare_items(item_a, item_b) {
        const opts = this._grid_sort_opts;
        const folder_pos = opts ? opts.folder_pos : settings.folder_order_position();
        const reverse = opts ? opts.reverse : settings.reverse_order();
        const sort_ctx = opts?.sort_ctx ?? (typeof get_sort_ctx === 'function' ? get_sort_ctx() : null);
        const folder_ids = this._grid_folder_set instanceof Set
            ? this._grid_folder_set
            : folder_settings.get_strv('folder-children');
        return compare_grid_items(item_a, item_b, folder_pos, folder_ids, reverse, sort_ctx);
    };
}

function is_desktop_still_installed(app_id) {
    if (!app_id) return false;
    try {
        return Boolean(GioUnix.DesktopAppInfo.new(app_id));
    } catch (_e) {
        return false;
    }
}

function filter_pending_removed(view, items, pending_removed) {
    if (!pending_removed?.size || !Array.isArray(items)) return items;
    return items.filter((ic) => {
        if (!pending_removed.has(ic?.id)) return true;
        // Only destroy the icon if the id is absent from the fresh items list; the stale
        // view map may still reference a re-created icon for the same id.
        if (!items.some((other) => other?.id === ic.id)) ic.destroy?.();
        return false;
    });
}

function build_load_apps_override(original_load_apps, settings, pending_removed = null) {
    return function grid_load_apps() {
        const items = settings.show_favorite_apps()
            ? with_bypassed_is_favorite(this._appFavorites, () => original_load_apps.call(this))
            : original_load_apps.call(this);
        return filter_pending_removed(this, items, pending_removed);
    };
}

function folder_load_apps_override(original_load_apps, settings, pending_removed = null) {
    return function grid_folder_load_apps() {
        let items = settings.show_favorite_apps()
            ? with_bypassed_is_favorite(this._appFavorites, () => original_load_apps.call(this))
            : original_load_apps.call(this);
        items = filter_pending_removed(this, items, pending_removed);
        if (settings.sort_folder_contents() && Array.isArray(items)) {
            const reverse = settings.reverse_order();
            items.sort((a, b) => compare_folder_items(a, b, reverse));
            this._apps = items.map((ic) => ic.app);
        }
        return items;
    };
}

function drag_begin_override(original_on_drag_begin, settings) {
    return function grid_on_drag_begin(overview, source) {
        if (settings.show_favorite_apps() && source && this._items.get(source.id) === source) {
            return with_bypassed_is_favorite(
                this._appFavorites,
                () => original_on_drag_begin.call(this, overview, source),
            );
        }
        return original_on_drag_begin.call(this, overview, source);
    };
}

function build_redisplay_override(settings, folder_settings = null, get_sort_ctx = null) {
    return function grid_redisplay() {
        run_grid_redisplay(
            this,
            settings,
            folder_settings,
            apply_folder_dialog_style,
            get_sort_ctx,
            sync_folder_icon_tints,
        );
    };
}

function add_folder_dialog_override(original_add_folder_dialog, settings) {
    return function grid_add_folder_dialog(dialog) {
        original_add_folder_dialog.call(this, dialog);
        apply_folder_dialog_style(dialog, settings);
    };
}

export function patch_app_display(
    injection_manager, settings, folder_settings, get_sort_ctx = null, pending_removed = null,
) {
    const app_proto = AppDisplay.AppDisplay.prototype;
    const fld_proto = AppDisplay.FolderView.prototype;
    const patches = [
        [app_proto, '_compareItems', () => build_compare_items_override(settings, folder_settings, get_sort_ctx)],
        [app_proto, '_loadApps', (orig) => build_load_apps_override(orig, settings, pending_removed)],
        [app_proto, '_onDragBegin', (orig) => drag_begin_override(orig, settings)],
        [app_proto, '_redisplay', () => build_redisplay_override(settings, folder_settings, get_sort_ctx)],
        [app_proto, 'addFolderDialog', (orig) => add_folder_dialog_override(orig, settings)],
        [fld_proto, '_loadApps', (orig) => folder_load_apps_override(orig, settings, pending_removed)],
    ];
    for (const [proto, method, factory] of patches) injection_manager.overrideMethod(proto, method, factory);
}

export function prune_pending_removed(pending_removed, app_system) {
    if (!pending_removed?.size) return;
    for (const id of [...pending_removed]) {
        if (!app_system?.lookup_app(id) || is_desktop_still_installed(id)) pending_removed.delete(id);
    }
}

export function reset_grid_after_uninstall(app_display, settings, pending_removed, app_id, run_reorder) {
    app_display?._currentDialog?.popdown?.();
    const still_here = is_desktop_still_installed(app_id);
    if (app_id && !still_here) {
        pending_removed?.add(app_id);
        const excl = settings?.excluded_from_auto_group?.() ?? [];
        if (excl.includes(app_id)) settings.set_excluded_from_auto_group(excl.filter((id) => id !== app_id));
        const favs = AppFavorites.getAppFavorites();
        if (favs?.isFavorite(app_id)) favs.removeFavorite(app_id);
    }
    app_display?.goToPage?.(0, false);
    run_reorder?.();
    return still_here;
}

export function populate_mtime_cache(app_system, mtime_cache, installed = null, on_done = null) {
    // Stat .desktop files asynchronously so the Shell main thread is never blocked by
    // hundreds of synchronous query_info calls. on_done fires once all stats have settled.
    mtime_cache.clear();
    const apps = installed ?? app_system.get_installed();
    const targets = [];
    for (let i = 0; i < apps.length; i += 1) {
        const info = apps[i];
        try {
            const id = typeof info?.get_id === 'function' ? info.get_id() : '';
            const path = typeof info?.get_filename === 'function' ? info.get_filename() : '';
            if (id && path) targets.push({ id, file: Gio.File.new_for_path(path) });
        } catch (_e) { /* skip unreadable entries */ }
    }
    if (targets.length === 0) {
        on_done?.();
        return;
    }
    let pending = targets.length;
    const done = () => {
        pending -= 1;
        if (pending === 0) on_done?.();
    };
    for (const { id, file } of targets) {
        file.query_info_async('time::modified', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null,
            (_f, res) => {
                try {
                    const dt = file.query_info_finish(res).get_modification_date_time();
                    if (dt) mtime_cache.set(id, dt.to_unix());
                } catch (_e) {
                    mtime_cache.set(id, 0);
                }
                done();
            });
    }
}

export function sync_folder_dialogs_style(app_display, settings, clear = false) {
    const seen = new Set();
    const sync_dlg = (dlg) => {
        if (!dlg || seen.has(dlg)) return;
        seen.add(dlg);
        if (clear) clear_folder_dialog_style(dlg);
        else apply_folder_dialog_style(dlg, settings);
    };
    const folder_icons = app_display?._folderIcons;
    if (Array.isArray(folder_icons)) {
        for (let i = 0; i < folder_icons.length; i += 1) sync_dlg(folder_icons[i]?._dialog);
    }
    sync_dlg(app_display?._currentDialog);
}
