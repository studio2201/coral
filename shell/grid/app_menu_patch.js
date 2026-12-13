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
import { build_software_details_params, classify_uninstall_target } from '../../core/ui/app_uninstall.js';

const FLATPAK_SYS_BUS = 'org.freedesktop.Flatpak.SystemHelper';
const FLATPAK_SYS_PATH = '/org/freedesktop/Flatpak/SystemHelper';

export class AppMenuPatch {
    constructor(injection_manager, settings, on_reconcile, app_display = null, on_app_removed = null) {
        Object.assign(this, { _injection_manager: injection_manager, _settings: settings,
            _on_reconcile: on_reconcile, _on_app_removed: on_app_removed });
        this._app_system = Shell.AppSystem.get_default();
        this._user_data_dir = GLib.get_user_data_dir();
        this._user_apps_dir = GLib.build_filenamev([this._user_data_dir, 'applications']);
        this._usr_readonly = this._check_usr_readonly();
        this._cancel = new Gio.Cancellable();
        for (const s of ['_menus', '_bound_menus', '_active_dialogs']) this[s] = new Set();
        this._destroyed = false;
        const self = this;
        injection_manager.overrideMethod(AppMenu.prototype, 'setApp', (orig) => function coral_set_app(app) {
            orig.call(this, app);
            self._ensure_menu_item(this, app);
        });
        this._scan_existing_menus(app_display);
    }
    _check_usr_readonly() {
        try {
            const info = Gio.File.new_for_path('/usr').query_filesystem_info('filesystem::readonly', null);
            return Boolean(info?.get_attribute_boolean('filesystem::readonly'));
        } catch (_err) {
            return false;
        }
    }
    _scan_existing_menus(app_display) {
        const scan = (list) => {
            for (const c of list ?? []) {
                const ic = c?._menu ? c : c?.child;
                if (ic?._menu && ic.app) this._ensure_menu_item(ic._menu, ic.app);
            }
        };
        scan(Main.overview?.dash?._box?.get_children?.());
        scan(app_display?._orderedItems);
        for (const fi of app_display?._folderIcons ?? []) scan(fi?.view?._orderedItems);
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
            item.connect('destroy', () => menu._coral_exclude_item === item && delete menu._coral_exclude_item);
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
            menu.connectObject?.('destroy', () => this._cleanup_menu(menu), 'open-state-changed', (_m, open) => open &&
                menu._coral_uninstall_item && this._sync_uninstall_state(menu, menu._coral_uninstall_item, menu._app), this);
        }
        this._sync_item_state(item, app);
        this._sync_uninstall_state(menu, u_item, app);
        return item;
    }
    _sync_item_state(item, app) {
        if (!item || this._destroyed || !this._settings) return;
        const app_id = app?.get_id?.() || '';
        item.visible = Boolean(app_id);
        if (!app_id) return;
        const excluded = this._settings.excluded_from_auto_group().includes(app_id);
        item.label.text = excluded ? 'Allow in Auto-Folders' : 'Keep Out of Auto-Folders';
    }
    _sync_uninstall_state(menu, item, app) {
        if (!item || this._destroyed || !this._settings) return;
        if (!this._settings.show_uninstall_in_menu()) {
            menu._coral_uninstall_target = { mode: 'none', label: '' };
            item.visible = false;
            return;
        }
        const app_id = app?.get_id?.() || '';
        const fresh_app = (app_id && this._app_system?.lookup_app(app_id)) || app;
        const info = fresh_app?.app_info ?? fresh_app?.get_app_info?.();
        const desktop_file = info?.get_filename?.() || '';
        const has_sw = Boolean(this._app_system?.lookup_app('org.gnome.Software.desktop'));
        const env = { x_flatpak: info?.get_string?.('X-Flatpak') || '', exec_line: info?.get_string?.('Exec') || '',
            user_data_dir: this._user_data_dir, usr_readonly: this._usr_readonly };
        const target = classify_uninstall_target(app_id, desktop_file, this._user_apps_dir, has_sw, env);
        menu._coral_uninstall_target = target;
        item.visible = target.mode !== 'none';
        if (item.visible) item.label.text = target.label;
    }
    _on_toggle(menu) {
        if (this._destroyed || !this._settings) return;
        const app_id = menu?._app?.get_id?.() || '';
        if (!app_id) return;
        const current = this._settings.excluded_from_auto_group();
        const next = current.includes(app_id) ? current.filter((id) => id !== app_id) : [...current, app_id];
        this._settings.set_excluded_from_auto_group(next);
        this._ensure_menu_item(menu, menu._app);
        this._on_reconcile?.();
    }
    _on_uninstall_activate(menu) {
        if (this._destroyed) return;
        const target = menu?._coral_uninstall_target;
        const app_id = menu?._app?.get_id?.() || '';
        const app_name = menu?._app?.get_name?.() || app_id || 'this app';
        menu.close?.();
        if (!target || target.mode === 'none') return;
        if (target.mode === 'flatpak-system') {
            this._confirm_action(`Uninstall "${app_name}"?`,
                `Removes Flatpak app ${target.flatpak_id} from this system.`, 'Uninstall',
                () => this._uninstall_system_flatpak(app_name, target.ref, app_id));
        } else if (target.mode === 'trash-desktop') {
            this._confirm_action(`Remove "${app_name}" launcher?`, `Moves ${target.path} to Trash.`,
                'Remove Launcher', () => this._trash_desktop_file(app_name, target.path, app_id));
        } else if (target.mode === 'gnome-software') this._open_software_details(target.app_id);
    }
    _confirm_action(title_text, desc_text, confirm_label, on_confirm) {
        if (this._destroyed) return;
        const dialog = new ModalDialog.ModalDialog({ styleClass: 'prompt-dialog' });
        const box = new St.BoxLayout({ style_class: 'message-dialog-content',
            orientation: Clutter.Orientation.VERTICAL, x_expand: true });
        for (const [cls, text] of [['title', title_text], ['description', desc_text]]) {
            const lbl = new St.Label({ style_class: `message-dialog-${cls}`, text });
            lbl.clutter_text.line_wrap = true;
            box.add_child(lbl);
        }
        dialog.contentLayout.add_child(box);
        this._active_dialogs.add(dialog);
        dialog.connect('destroy', () => this._active_dialogs.delete(dialog));
        dialog.addButton({ label: 'Cancel', action: () => dialog.close(), key: Clutter.KEY_Escape });
        const btn = dialog.addButton({ label: confirm_label, action: () => [dialog.close(), on_confirm()] });
        btn.add_style_class_name('destructive-action');
        if (!dialog.open()) dialog.destroy();
    }
    _dbus_call(conn, [dest, path, iface, method], args, opts = {}) {
        if (this._cancel.is_cancelled()) return;
        const cancel = this._cancel;
        conn.call(dest, path, iface, method, args, null, opts.flags ?? Gio.DBusCallFlags.NONE,
            opts.timeout ?? -1, cancel, (bus, res) => {
                if (cancel.is_cancelled()) return;
                let ok = false;
                try {
                    bus.call_finish(res);
                    ok = true;
                } catch (err) {
                    if (err?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
                    console.warn(opts.warn, err);
                    if (opts.notify_err) Main.notify('Coral', opts.notify_err);
                }
                if (ok) opts.on_ok?.(bus);
                opts.on_done?.(bus, ok);
            });
    }
    _sys_helper(bus, method, variant, opts) {
        this._dbus_call(bus, [FLATPAK_SYS_BUS, FLATPAK_SYS_PATH, FLATPAK_SYS_BUS, method], variant, {
            flags: Gio.DBusCallFlags.ALLOW_INTERACTIVE_AUTHORIZATION, ...opts });
    }
    _uninstall_system_flatpak(app_name, ref, app_id) {
        if (!ref) return;
        const us0 = new GLib.Variant('(us)', [0, '']);
        this._sys_helper(Gio.DBus.system, 'Uninstall', new GLib.Variant('(uss)', [0, ref, '']), { timeout: 120000,
            warn: `[coral] Flatpak uninstall failed for ${ref}:`, notify_err: `Could not uninstall ${app_name}`,
            on_ok: (bus) => this._sys_helper(bus, 'RunTriggers', us0, { timeout: 30000,
                warn: '[coral] Flatpak triggers failed:', on_done: () => {
                    this._sys_helper(bus, 'PruneLocalRepo', us0, { timeout: 30000, warn: '[coral] Flatpak prune failed:' });
                    const kept = this._on_app_removed?.(app_id);
                    this.refresh_all();
                    Main.notify('Coral', kept ? `Uninstalled ${app_name} (Flatpak); built-in OS app remains`
                        : `Uninstalled ${app_name}`);
                } }) });
    }
    _open_software_details(app_id) {
        const params = build_software_details_params(app_id);
        if (!params) return;
        Main.overview.hide();
        this._dbus_call(Gio.DBus.session, ['org.gnome.Software', '/org/gnome/Software', 'org.gtk.Actions', 'Activate'],
            new GLib.Variant('(sava{sv})', [params[0], [new GLib.Variant('(ss)', params[1])], {}]),
            { warn: `[coral] GNOME Software details failed for ${app_id}:` });
    }
    _trash_desktop_file(app_name, path, app_id) {
        if (!path || this._cancel.is_cancelled()) return;
        const cancel = this._cancel;
        Gio.File.new_for_path(path).trash_async(GLib.PRIORITY_DEFAULT, cancel, (source, res) => {
            if (cancel.is_cancelled()) return;
            try {
                source.trash_finish(res);
                this._on_app_removed?.(app_id);
                this.refresh_all();
                Main.notify('Coral', `Removed ${app_name} launcher`);
            } catch (err) {
                if (!err?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                    console.warn(`[coral] Failed to trash launcher ${path}:`, err);
                    Main.notify('Coral', `Could not remove ${app_name} launcher`);
                }
            }
        });
    }
    refresh_all() {
        if (this._destroyed || !this._settings) return;
        for (const menu of [...this._menus]) this._ensure_menu_item(menu, menu._app);
    }
    _cleanup_menu(menu) {
        this._menus.delete(menu);
        this._bound_menus.delete(menu);
        menu?.disconnectObject?.(this);
        for (const key of ['_coral_exclude_item', '_coral_uninstall_item']) {
            const item = menu?.[key];
            if (!item) continue;
            delete menu[key];
            item.destroy();
        }
        if (menu) delete menu._coral_uninstall_target;
    }
    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this._cancel?.cancel();
        for (const dlg of [...this._active_dialogs]) dlg.state === ModalDialog.State.CLOSED ? dlg.destroy() : dlg.close();
        this._active_dialogs.clear();
        for (const menu of [...this._menus]) this._cleanup_menu(menu);
        for (const menu of [...this._bound_menus]) menu?.disconnectObject?.(this);
        for (const set of [this._menus, this._bound_menus]) set.clear();
        this._injection_manager?.restoreMethod?.(AppMenu.prototype, 'setApp');
        this._injection_manager = this._app_system = this._settings = this._on_reconcile = this._on_app_removed = null;
    }
}
