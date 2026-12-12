// SPDX-License-Identifier: GPL-3.0-or-later
// Coral App Grid lifecycle coordinator, InjectionManager patcher, and named timer manager.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as OverviewControls from 'resource:///org/gnome/shell/ui/overviewControls.js';
import { handle_app_grid_open } from '../../core/grid/grid_reconciler.js';
import { ExtensionSettings } from '../../core/ui/settings/gsettings.js';
import { apply_auto_grouping_if_needed, sort_all_folders } from './folder_sorter.js';
import { create_folder_cache } from './folder_store.js';
import { patch_app_display, sync_folder_dialogs_style } from './grid_redisplay.js';

export class GridManager {
    constructor(extension) {
        this.extension = extension;
        this.ext_settings = extension.getSettings();
        this.settings = new ExtensionSettings(this.ext_settings);
        this._injection_manager = new InjectionManager();
        this._app_system = Shell.AppSystem.get_default();
        this._controls = Main.overview._overview.controls;
        this._app_display = this._controls.appDisplay;
        this._shell_settings = global.settings;
        this._folder_settings = this._app_display._folderSettings;
        this._folder_cache = create_folder_cache();
        this._currently_updating = false;
        this._dirty = true;
        this._reloading_theme = false;
        this._reorder_timeout_id = 0;
        this._current_style = null;

        try {
            this.load_theme();
            patch_app_display(this._injection_manager, this.settings, this._folder_settings);
            this._connect_listeners();
            this.reorder_grid();
        } catch (err) {
            this.destroy();
            throw err;
        }
    }

    load_theme() {
        this.unload_theme();
        try {
            const file = Gio.File.new_for_path(`${this.extension.path}/ui/stylesheet.css`);
            const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
            if (theme) {
                theme.load_stylesheet(file);
                this._current_style = file;
            }
        } catch (err) {
            console.error(err);
        }
    }

    unload_theme() {
        if (!this._current_style) return;
        try {
            const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
            if (theme) theme.unload_stylesheet(this._current_style);
        } catch (err) {
            console.warn('[coral] Failed to unload stylesheet:', err);
        }
        this._current_style = null;
    }

    _mark_dirty() {
        this._dirty = true;
        this.reorder_grid();
    }

    _connect_listeners() {
        this._shell_settings.connectObject('changed::favorite-apps', () => this._mark_dirty(), this);
        Main.overview.connectObject('item-drag-end', () => this._mark_dirty(), this);
        this._folder_settings.connectObject('changed::folder-children', () => {
            this._folder_cache.prune(this._folder_settings.get_strv('folder-children'));
            if (!this._currently_updating) this._mark_dirty();
        }, this);
        this._app_system.connectObject('installed-changed', () => this._mark_dirty(), this);
        const style_keys = new Set([
            'show-folder-border', 'border-width', 'border-radius', 'border-color-rgba',
        ]);
        this.ext_settings.connectObject('changed', (_s, key) => {
            if (key === 'managed-folder-merges') return;
            if (style_keys.has(key)) {
                sync_folder_dialogs_style(this._app_display, this.settings, false);
                return;
            }
            this._mark_dirty();
        }, this);
        const theme_ctx = St.ThemeContext.get_for_stage(global.stage);
        theme_ctx.connectObject('changed', () => {
            if (this._reloading_theme) return;
            const theme = theme_ctx.get_theme();
            if (theme && this._current_style &&
                theme.get_custom_stylesheets().some((f) => f.equal(this._current_style))) {
                return;
            }
            this._reloading_theme = true;
            try {
                this.load_theme();
            } finally {
                this._reloading_theme = false;
            }
        }, this);
        this._controls._stateAdjustment.connectObject('notify::value', () => {
            if (this._controls._stateAdjustment.gestureInProgress) return;
            if (this._controls._stateAdjustment.value === OverviewControls.ControlsState.APP_GRID) {
                handle_app_grid_open(this, this._app_display, this.settings, () => this.reorder_grid());
            }
        }, this);
    }

    _run_reorder_pass() {
        if (!this._app_display || !this.settings) return;
        this._currently_updating = true;
        this._dirty = false;
        this._app_display._coral_suppress_redisplay = true;
        try {
            let installed = null;
            if (this.settings.auto_group_overflow()) {
                installed = this._app_system.get_installed();
                const fav_set = this.settings.show_favorite_apps()
                    ? new Set()
                    : new Set(this._shell_settings.get_strv('favorite-apps'));
                apply_auto_grouping_if_needed(
                    this._folder_settings,
                    this._app_system,
                    fav_set,
                    this.settings.max_items_per_page(),
                    this.settings.auto_group_mode(),
                    this._folder_cache,
                    this.settings,
                    installed,
                );
            }
            if (this.settings.sort_folder_contents()) {
                sort_all_folders(
                    this._folder_settings,
                    this._app_system,
                    this.settings.reverse_order(),
                    this._folder_cache,
                    installed,
                );
            }
            this._app_display._coral_suppress_redisplay = false;
            this._app_display._redisplay();
        } catch (err) {
            console.error(err);
        } finally {
            if (this._app_display) this._app_display._coral_suppress_redisplay = false;
            this._currently_updating = false;
        }
    }

    reorder_grid() {
        if (!this._app_display || this._currently_updating) return;
        if (this._reorder_timeout_id !== 0) {
            GLib.Source.remove(this._reorder_timeout_id);
            this._reorder_timeout_id = 0;
        }
        this._reorder_timeout_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            this._reorder_timeout_id = 0;
            this._run_reorder_pass();
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._reorder_timeout_id, '[coral] reorder-grid');
    }

    destroy() {
        Main.overview.disconnectObject(this);
        this._controls._stateAdjustment.disconnectObject(this);
        this._app_system.disconnectObject(this);
        this._shell_settings.disconnectObject(this);
        this.ext_settings.disconnectObject(this);
        this._folder_settings.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);

        if (this._reorder_timeout_id !== 0) {
            GLib.Source.remove(this._reorder_timeout_id);
            this._reorder_timeout_id = 0;
        }
        this._currently_updating = false;
        this._dirty = false;
        delete this._app_display._coral_suppress_redisplay;
        sync_folder_dialogs_style(this._app_display, this.settings, true);
        this._injection_manager.clear();
        try {
            this._app_display._redisplay();
        } catch (err) {
            console.warn('[coral] Failed to redisplay app grid during teardown:', err);
        }
        this.unload_theme();
        this._folder_cache.clear();
        this.settings.destroy();
        this._folder_cache = null;
        this._injection_manager = null;
        this._app_system = null;
        this._controls = null;
        this._app_display = null;
        this._shell_settings = null;
        this._folder_settings = null;
        this.settings = null;
        this.ext_settings = null;
        this.extension = null;
    }
}
