// SPDX-License-Identifier: GPL-3.0-or-later
// AppMenu InjectionManager patch adding a Keep Out of Auto-Folders toggle item.

import { AppMenu } from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export class AppMenuPatch {
    constructor(injection_manager, settings, on_reconcile, app_display = null) {
        this._settings = settings;
        this._on_reconcile = on_reconcile;
        this._menus = new Set();
        this._bound_menus = new Set();
        this._destroyed = false;
        const self = this;
        injection_manager.overrideMethod(AppMenu.prototype, 'setApp', (orig) => {
            return function coral_set_app(app) {
                orig.call(this, app);
                self._ensure_menu_item(this, app);
            };
        });
        this._scan_existing_menus(app_display);
    }

    _scan_existing_menus(app_display) {
        const dash_children = Main.overview?.dash?._box?.get_children?.();
        if (Array.isArray(dash_children)) {
            for (let i = 0; i < dash_children.length; i += 1) {
                const child = dash_children[i];
                const icon = child?._menu ? child : child?.child;
                if (icon?._menu && icon.app) this._ensure_menu_item(icon._menu, icon.app);
            }
        }
        const grid_items = app_display?._orderedItems;
        if (Array.isArray(grid_items)) {
            for (let i = 0; i < grid_items.length; i += 1) {
                const icon = grid_items[i];
                if (icon?._menu && icon.app) this._ensure_menu_item(icon._menu, icon.app);
            }
        }
        const folder_icons = app_display?._folderIcons;
        if (Array.isArray(folder_icons)) {
            for (let i = 0; i < folder_icons.length; i += 1) {
                const f_items = folder_icons[i]?.view?._orderedItems;
                if (!Array.isArray(f_items)) continue;
                for (let j = 0; j < f_items.length; j += 1) {
                    const icon = f_items[j];
                    if (icon?._menu && icon.app) this._ensure_menu_item(icon._menu, icon.app);
                }
            }
        }
    }

    _ensure_menu_item(menu, app = menu?._app) {
        if (!menu || this._destroyed || !this._settings) return null;
        let item = menu._coral_exclude_item;
        if (!item) {
            item = new PopupMenu.PopupMenuItem('Keep Out of Auto-Folders');
            item.connect('activate', () => this._on_toggle(menu));
            item.connect('destroy', () => {
                if (menu._coral_exclude_item === item) delete menu._coral_exclude_item;
                this._menus.delete(menu);
            });
            const items = typeof menu._getMenuItems === 'function' ? menu._getMenuItems() : [];
            const fav_idx = menu._toggleFavoriteItem ? items.indexOf(menu._toggleFavoriteItem) : -1;
            menu.addMenuItem(item, fav_idx >= 0 ? fav_idx + 1 : undefined);
            menu._coral_exclude_item = item;
        }
        this._menus.add(menu);
        if (!this._bound_menus.has(menu)) {
            this._bound_menus.add(menu);
            menu.connectObject?.('destroy', () => this._cleanup_menu(menu), this);
        }
        this._sync_item_state(item, app);
        return item;
    }

    _sync_item_state(item, app) {
        if (!item || this._destroyed || !this._settings) return;
        const app_id = app?.get_id?.() || '';
        if (!app_id) {
            item.visible = false;
            return;
        }
        item.visible = true;
        const excluded = this._settings.excluded_from_auto_group().includes(app_id);
        item.setOrnament(excluded ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
    }

    _on_toggle(menu) {
        if (this._destroyed || !this._settings) return;
        const app_id = menu?._app?.get_id?.() || '';
        if (!app_id) return;
        const current = this._settings.excluded_from_auto_group();
        const has = current.includes(app_id);
        const next = has ? current.filter((id) => id !== app_id) : [...current, app_id];
        this._settings.set_excluded_from_auto_group(next);
        this._ensure_menu_item(menu, menu._app);
        this._on_reconcile?.();
    }

    refresh() {
        if (this._destroyed || !this._settings) return;
        for (const menu of [...this._menus]) {
            this._ensure_menu_item(menu, menu._app);
        }
    }

    _cleanup_menu(menu) {
        this._menus.delete(menu);
        this._bound_menus.delete(menu);
        menu?.disconnectObject?.(this);
        const item = menu?._coral_exclude_item;
        if (item) {
            delete menu._coral_exclude_item;
            item.destroy();
        }
    }

    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        for (const menu of [...this._menus]) {
            this._cleanup_menu(menu);
        }
        for (const menu of [...this._bound_menus]) {
            menu?.disconnectObject?.(this);
        }
        this._menus.clear();
        this._bound_menus.clear();
        this._settings = null;
        this._on_reconcile = null;
    }
}
