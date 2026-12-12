// SPDX-License-Identifier: GPL-3.0-or-later
// AppDisplay method overrides, InjectionManager patcher, and folder dialog style sync.

import Shell from 'gi://Shell';
import * as AppDisplay from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import { apply_folder_dialog_style, clear_folder_dialog_style } from '../../core/ui/folder_style.js';
import { run_coral_redisplay } from '../../core/grid/grid_reconciler.js';
import { alphabetical_compare, compare_grid_items } from '../../core/grid/grid_sorter.js';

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
    return cmp !== 0 ? cmp : alphabetical_compare(item_a?.id || item_a?._id, item_b?.id || item_b?._id, reverse);
}

function build_compare_items_override(settings, folder_settings) {
    return function coral_compare_items(item_a, item_b) {
        const folder_pos = settings.folder_order_position();
        const reverse = settings.reverse_order();
        const folder_ids = this._coral_folder_set instanceof Set
            ? this._coral_folder_set
            : (folder_settings ? folder_settings.get_strv('folder-children') : []);
        return compare_grid_items(item_a, item_b, folder_pos, folder_ids, reverse);
    };
}

function build_load_apps_override(original_load_apps, settings) {
    return function coral_load_apps() {
        if (!settings.show_favorite_apps()) return original_load_apps.call(this);
        const app_icons = with_bypassed_is_favorite(this._appFavorites, () => original_load_apps.call(this));
        const app_sys = Shell.AppSystem.get_default();
        const fav_mgr = this._appFavorites || AppFavorites.getAppFavorites();
        const favorites = fav_mgr.getFavorites();
        if (!Array.isArray(favorites) || favorites.length === 0) return app_icons;

        const existing_ids = new Set(app_icons.map((icon) => icon.id));
        const folder_app_ids = new Set();
        if (Array.isArray(this._folderIcons)) {
            for (let i = 0; i < this._folderIcons.length; i += 1) {
                const f_icon = this._folderIcons[i];
                const ids = typeof f_icon?.getAppIds === 'function' ? f_icon.getAppIds() : [];
                for (let j = 0; j < ids.length; j += 1) folder_app_ids.add(ids[j]);
            }
        }

        const is_draggable =
            global.settings.is_writable('favorite-apps') ||
            global.settings.is_writable('app-picker-layout');

        for (let i = 0; i < favorites.length; i += 1) {
            const fav_app = favorites[i];
            const app_id = fav_app ? fav_app.get_id() : '';
            if (!app_id || existing_ids.has(app_id) || folder_app_ids.has(app_id)) continue;
            const app_info = fav_app.get_app_info ? fav_app.get_app_info() : null;
            if (app_info && this._parentalControlsManager &&
                !this._parentalControlsManager.shouldShowApp(app_info)) {
                continue;
            }
            let icon = this._items.get(app_id);
            if (!icon) {
                const resolved_app = app_sys.lookup_app(app_id) || fav_app;
                icon = new AppDisplay.AppIcon(resolved_app, { isDraggable: is_draggable });
            }
            app_icons.push(icon);
            existing_ids.add(app_id);
        }
        return app_icons;
    };
}

function folder_compare_override(original_compare_items, settings) {
    return function coral_folder_compare_items(item_a, item_b) {
        if (!settings.sort_folder_contents()) return original_compare_items.call(this, item_a, item_b);
        return compare_folder_items(item_a, item_b, settings.reverse_order());
    };
}

function folder_load_apps_override(original_load_apps, settings) {
    return function coral_folder_load_apps() {
        const items = settings.show_favorite_apps()
            ? with_bypassed_is_favorite(this._appFavorites, () => original_load_apps.call(this))
            : original_load_apps.call(this);
        if (settings.sort_folder_contents() && Array.isArray(items)) {
            items.sort((a, b) => compare_folder_items(a, b, settings.reverse_order()));
            if (Array.isArray(this._apps)) this._apps = items.map((ic) => ic.app);
        }
        return items;
    };
}

function drag_begin_override(original_on_drag_begin, settings) {
    return function coral_on_drag_begin(overview, source) {
        if (settings.show_favorite_apps() && source && this._items?.get(source.id) === source) {
            return with_bypassed_is_favorite(
                this._appFavorites,
                () => original_on_drag_begin.call(this, overview, source),
            );
        }
        return original_on_drag_begin.call(this, overview, source);
    };
}

function build_redisplay_override(settings, folder_settings = null) {
    return function coral_redisplay() {
        run_coral_redisplay(this, settings, folder_settings, apply_folder_dialog_style);
    };
}

function add_folder_dialog_override(original_add_folder_dialog, settings) {
    return function coral_add_folder_dialog(dialog) {
        original_add_folder_dialog.call(this, dialog);
        apply_folder_dialog_style(dialog, settings);
    };
}

export function patch_app_display(injection_manager, settings, folder_settings) {
    const app_proto = AppDisplay.AppDisplay.prototype;
    const fld_proto = AppDisplay.FolderView.prototype;
    const patches = [
        [app_proto, '_compareItems', () => build_compare_items_override(settings, folder_settings)],
        [app_proto, '_loadApps', (orig) => build_load_apps_override(orig, settings)],
        [app_proto, '_onDragBegin', (orig) => drag_begin_override(orig, settings)],
        [app_proto, '_redisplay', () => build_redisplay_override(settings, folder_settings)],
        [app_proto, 'addFolderDialog', (orig) => add_folder_dialog_override(orig, settings)],
        [fld_proto, '_loadApps', (orig) => folder_load_apps_override(orig, settings)],
        [fld_proto, '_compareItems', (orig) => folder_compare_override(orig, settings)],
    ];
    for (const [proto, method, factory] of patches) injection_manager.overrideMethod(proto, method, factory);
}

export function sync_folder_dialogs_style(app_display, settings, clear = false) {
    const sync_dlg = (dlg) => (clear ? clear_folder_dialog_style(dlg) : apply_folder_dialog_style(dlg, settings));
    const folder_icons = app_display?._folderIcons;
    if (Array.isArray(folder_icons)) {
        for (let i = 0; i < folder_icons.length; i += 1) {
            if (folder_icons[i]?._dialog) sync_dlg(folder_icons[i]._dialog);
        }
    }
    if (app_display?._currentDialog) sync_dlg(app_display._currentDialog);
}
