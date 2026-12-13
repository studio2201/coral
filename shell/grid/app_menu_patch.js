// SPDX-License-Identifier: GPL-3.0-or-later
// AppMenu InjectionManager patch adding Keep Out of Auto-Folders and Uninstall / Remove Launcher items.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { AppMenu } from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { build_uninstall_dbus_params, classify_uninstall_target } from '../../core/ui/app_uninstall.js';

export class AppMenuPatch {
    constructor(injection_manager, settings, on_reconcile, app_display = null) {
        this._injection_manager = injection_manager;
        this._settings = settings;
        this._on_reconcile = on_reconcile;
        this._app_system = Shell.AppSystem.get_default();
        this._user_apps_dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications']);
        this._cancel = new Gio.Cancellable();
        this._menus = new Set();
        this._bound_menus = new Set();
        this._active_dialogs = new Set();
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
            for (const child of dash_children) {
                const icon = child?._menu ? child : child?.child;
                if (icon?._menu && icon.app) this._ensure_menu_item(icon._menu, icon.app);
            }
        }
        for (const icon of app_display?._orderedItems ?? []) {
            if (icon?._menu && icon.app) this._ensure_menu_item(icon._menu, icon.app);
        }
        for (const fi of app_display?._folderIcons ?? []) {
            for (const icon of fi?.view?._orderedItems ?? []) {
                if (icon?._menu && icon.app) this._ensure_menu_item(icon._menu, icon.app);
            }
        }
    }

    _insert_after(menu, item, anchor) {
        const items = typeof menu._getMenuItems === 'function' ? menu._getMenuItems() : [];
        const idx = anchor ? items.indexOf(anchor) : -1;
        menu.addMenuItem(item, idx >= 0 ? idx + 1 : undefined);
    }

    _ensure_menu_item(menu, app = menu?._app) {
        if (!menu || this._destroyed || !this._settings) return null;
        let item = menu._coral_exclude_item;
        if (!item) {
            item = new PopupMenu.PopupMenuItem('Keep Out of Auto-Folders');
            item.connect('activate', () => this._on_toggle(menu));
            item.connect('destroy', () => {
                if (menu._coral_exclude_item === item) delete menu._coral_exclude_item;
            });
            this._insert_after(menu, item, menu._toggleFavoriteItem);
            menu._coral_exclude_item = item;
        }
        let u_item = menu._coral_uninstall_item;
        if (!u_item) {
            u_item = new PopupMenu.PopupMenuItem('Uninstall…');
            u_item.connect('activate', () => this._on_uninstall_activate(menu));
            u_item.connect('destroy', () => {
                if (menu._coral_uninstall_item === u_item) delete menu._coral_uninstall_item;
                delete menu._coral_uninstall_target;
            });
            this._insert_after(menu, u_item, menu._detailsItem || item);
            menu._coral_uninstall_item = u_item;
        }
        this._menus.add(menu);
        if (!this._bound_menus.has(menu)) {
            this._bound_menus.add(menu);
            menu.connectObject?.('destroy', () => this._cleanup_menu(menu), this);
        }
        this._sync_item_state(item, app);
        this._sync_uninstall_state(menu, u_item, app);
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

    _sync_uninstall_state(menu, item, app) {
        if (!item || this._destroyed || !this._settings) return;
        if (!this._settings.show_uninstall_in_menu()) {
            menu._coral_uninstall_target = { mode: 'none', label: '' };
            item.visible = false;
            return;
        }
        const app_id = app?.get_id?.() || '';
        const desktop_file = app?.app_info?.get_filename?.() || app?.get_app_info?.()?.get_filename?.() || '';
        const has_sw = Boolean(this._app_system?.lookup_app('org.gnome.Software.desktop'));
        const target = classify_uninstall_target(app_id, desktop_file, this._user_apps_dir, has_sw);
        menu._coral_uninstall_target = target;
        if (target.mode === 'none') {
            item.visible = false;
            return;
        }
        item.label.text = target.label;
        item.visible = true;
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

    _on_uninstall_activate(menu) {
        if (this._destroyed) return;
        const target = menu?._coral_uninstall_target;
        if (!target || target.mode === 'none') return;
        if (target.mode === 'gnome-software') {
            this._launch_gnome_software_uninstall(target.app_id);
        } else if (target.mode === 'trash-desktop') {
            const app_name = menu?._app?.get_name?.() || menu?._app?.get_id?.() || 'this app';
            this._confirm_trash_launcher(app_name, target.path);
        }
    }

    _launch_gnome_software_uninstall(app_id) {
        const params = build_uninstall_dbus_params(app_id);
        if (!params || this._cancel.is_cancelled()) return;
        const [action, id] = params;
        const cancel = this._cancel;
        const payload = new GLib.Variant('(sava{sv})', [action, [GLib.Variant.new_string(id)], {}]);
        Main.overview.hide();
        Gio.DBus.session.call(
            'org.gnome.Software', '/org/gnome/Software', 'org.gtk.Actions', 'Activate',
            payload, null, Gio.DBusCallFlags.NONE, -1, cancel, (conn, res) => {
                if (cancel.is_cancelled()) return;
                try {
                    conn.call_finish(res);
                } catch (err) {
                    if (!err?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                        console.warn(`[coral] GNOME Software uninstall failed for ${id}:`, err);
                    }
                }
            },
        );
    }

    _confirm_trash_launcher(app_name, path) {
        if (this._destroyed || !path) return;
        const dialog = new ModalDialog.ModalDialog({ styleClass: 'prompt-dialog' });
        const box = new St.BoxLayout({
            style_class: 'message-dialog-content', orientation: Clutter.Orientation.VERTICAL, x_expand: true,
        });
        const title = new St.Label({ style_class: 'message-dialog-title', text: `Remove "${app_name}" launcher?` });
        title.clutter_text.line_wrap = true;
        const desc = new St.Label({ style_class: 'message-dialog-description', text: `Moves ${path} to Trash.` });
        desc.clutter_text.line_wrap = true;
        box.add_child(title);
        box.add_child(desc);
        dialog.contentLayout.add_child(box);
        this._active_dialogs.add(dialog);
        dialog.connect('destroy', () => this._active_dialogs.delete(dialog));
        dialog.addButton({ label: 'Cancel', action: () => dialog.close(), key: Clutter.KEY_Escape });
        const rm_btn = dialog.addButton({
            label: 'Remove Launcher',
            action: () => {
                dialog.close();
                this._trash_desktop_file(path);
            },
        });
        rm_btn.add_style_class_name('destructive-action');
        if (!dialog.open()) dialog.destroy();
    }

    _trash_desktop_file(path) {
        if (!path || this._cancel.is_cancelled()) return;
        const cancel = this._cancel;
        Gio.File.new_for_path(path).trash_async(GLib.PRIORITY_DEFAULT, cancel, (source, res) => {
            if (cancel.is_cancelled()) return;
            try {
                source.trash_finish(res);
            } catch (err) {
                if (!err?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                    console.warn(`[coral] Failed to trash launcher ${path}:`, err);
                }
            }
        });
    }

    refresh_all() {
        if (this._destroyed || !this._settings) return;
        for (const menu of [...this._menus]) {
            this._ensure_menu_item(menu, menu._app);
        }
    }

    _cleanup_menu(menu) {
        this._menus.delete(menu);
        this._bound_menus.delete(menu);
        menu?.disconnectObject?.(this);
        for (const key of ['_coral_exclude_item', '_coral_uninstall_item']) {
            const item = menu?.[key];
            if (item) {
                delete menu[key];
                item.destroy();
            }
        }
        if (menu) delete menu._coral_uninstall_target;
    }

    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this._cancel?.cancel();
        for (const dlg of [...this._active_dialogs]) {
            if (dlg.state === ModalDialog.State.CLOSED) dlg.destroy();
            else dlg.close();
        }
        this._active_dialogs.clear();
        for (const menu of [...this._menus]) this._cleanup_menu(menu);
        for (const menu of [...this._bound_menus]) menu?.disconnectObject?.(this);
        this._menus.clear();
        this._bound_menus.clear();
        this._injection_manager?.restoreMethod?.(AppMenu.prototype, 'setApp');
        this._injection_manager = null;
        this._app_system = null;
        this._settings = null;
        this._on_reconcile = null;
    }
}
