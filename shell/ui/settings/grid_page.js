// SPDX-License-Identifier: GPL-3.0-or-later
// Libadwaita Grid & Auto-Groups preferences page: overflow auto-grouping, sorting, and favorites.

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import GioUnix from 'gi://GioUnix';
import Gtk from 'gi://Gtk';
import { dissolve_coral_folders } from '../../grid/folder_sorter.js';
import { AUTO_GROUP_MODES, FOLDER_POSITIONS, SORT_MODES } from '../../../core/ui/settings/gsettings.js';
import { make_combo_row, make_spin_row, make_switch_row } from './prefs_pages.js';

function make_density_spin(title, subtitle, max, state, get_fn, set_fn) {
    let spin = null;
    const [row, widget] = make_spin_row(title, subtitle, get_fn(), 0, max, 1, (v) => {
        if (state.syncing) return;
        const next = v === 1 ? (get_fn() >= 2 ? 0 : 2) : v;
        if (next !== v && spin) {
            state.syncing = true;
            try {
                spin.set_value(next);
            } finally {
                state.syncing = false;
            }
        }
        set_fn(next);
    });
    spin = widget;
    return [row, spin];
}

function build_auto_group_group(settings, state) {
    const auto_group = new Adw.PreferencesGroup({
        title: 'Smart Auto-Group &amp; Grid Density',
        description: 'Group loose apps to prevent overflow pages and customize App Grid rows and columns',
    });
    const [ag_row, ag_sw] = make_switch_row(
        'Smart Auto-Group to Prevent Overflow Page',
        'Automatically group loose apps into labeled category folders when Page 1 fills up',
        settings.auto_group_overflow(),
        (v) => { if (!state.syncing) settings.set_auto_group_overflow(v); },
    );
    const [mode_row, mode_combo] = make_combo_row(
        'Auto-Group Strategy',
        'Choose whether to create category folders only on page overflow or for all loose apps',
        ['Only When Needed to Stop Overflow Page (Default)', 'Always Group All Categorizable Apps into Folders'],
        AUTO_GROUP_MODES.indexOf(settings.auto_group_mode()),
        (idx) => {
            if (!state.syncing && idx >= 0 && idx < AUTO_GROUP_MODES.length) {
                settings.set_auto_group_mode(AUTO_GROUP_MODES[idx]);
            }
        },
    );
    const [cap_row, cap_spin] = make_spin_row(
        'Target Icons Per Page',
        'Single-page icon capacity when Columns/Rows are Auto (12–48, default 24)',
        settings.max_items_per_page(), 12, 48, 2,
        (v) => { if (!state.syncing) settings.set_max_items_per_page(v); },
    );
    const [cols_row, cols_spin] = make_density_spin(
        'Grid Columns (0 = Auto)',
        'Custom columns per App Grid page (0 = automatic, 2–12)',
        12, state, () => settings.grid_columns(), (v) => settings.set_grid_columns(v),
    );
    const [rows_row, rows_spin] = make_density_spin(
        'Grid Rows (0 = Auto)',
        'Custom rows per App Grid page (0 = automatic, 2–8)',
        8, state, () => settings.grid_rows(), (v) => settings.set_grid_rows(v),
    );
    const dissolve_row = new Adw.ActionRow({
        title: 'Unpack Auto-Created Category Folders',
        subtitle: 'Dissolve auto-created coral-* folders and Coral-merged apps back into loose icons on the App Grid',
    });
    const dissolve_btn = new Gtk.Button({ label: 'Unpack Auto-Groups', valign: Gtk.Align.CENTER });
    dissolve_btn.connect('clicked', () => {
        try {
            if (settings.auto_group_overflow()) settings.set_auto_group_overflow(false);
            dissolve_coral_folders(null, null, settings);
        } catch (err) {
            console.error('[coral] Failed to dissolve auto-created folders:', err);
        }
    });
    dissolve_row.add_suffix(dissolve_btn);
    dissolve_row.activatable_widget = dissolve_btn;

    for (const r of [ag_row, mode_row, cap_row, cols_row, rows_row, dissolve_row]) auto_group.add(r);
    return [auto_group, { ag_sw, mode_combo, cap_spin, cols_spin, rows_spin }];
}

const SORTING_SWITCH_ROWS = Object.freeze([
    Object.freeze({ id: 'sfc_sw', title: 'Sort Folder Contents Alphabetically',
        subtitle: 'Automatically sort the applications inside every App Folder in alphabetical order',
        get: 'sort_folder_contents', set: 'set_sort_folder_contents' }),
    Object.freeze({ id: 'rev_sw', title: 'Reverse Order',
        subtitle: 'Invert the active App Grid sort order (Z to A, least used, or oldest first)',
        get: 'reverse_order', set: 'set_reverse_order' }),
    Object.freeze({ id: 'fav_sw', title: 'Show Pinned Favorites in App Grid',
        subtitle: 'Also display pinned dock/dash favorite applications inside the main App Grid',
        get: 'show_favorite_apps', set: 'set_show_favorite_apps' }),
    Object.freeze({ id: 'rst_sw', title: 'Always Open App Grid on First Page',
        subtitle: 'Reset the App Grid to Page 1 whenever the Overview App Grid is opened',
        get: 'reset_page_on_open', set: 'set_reset_page_on_open' }),
    Object.freeze({ id: 'uni_sw', title: 'Show Uninstall Option in App Menus',
        subtitle: 'Add Uninstall or Remove Launcher to right-click menus in the App Grid and Dash',
        get: 'show_uninstall_in_menu', set: 'set_show_uninstall_in_menu' }),
]);

function build_sorting_group(settings, state) {
    const sort_group = new Adw.PreferencesGroup({
        title: 'App Grid Ordering &amp; Favorites',
        description: 'Configure sort mode, folder placement, reverse order, and favorite apps',
    });
    const [sm_row, sm_combo] = make_combo_row(
        'Sort Mode',
        'Order top-level applications alphabetically, by usage frequency, or by install time',
        ['Alphabetical', 'Most Used', 'Recently Installed'],
        SORT_MODES.indexOf(settings.sort_mode()),
        (idx) => { if (!state.syncing && idx >= 0 && idx < SORT_MODES.length) settings.set_sort_mode(SORT_MODES[idx]); },
    );
    const [pos_row, pos_combo] = make_combo_row(
        'Folder Placement',
        'Where App Folders appear relative to regular applications in the App Grid',
        ['Alphabetical — Mix Folders & Apps (Default)', 'Start of Grid — Folders First', 'End of Grid — Folders Last'],
        FOLDER_POSITIONS.indexOf(settings.folder_order_position()),
        (idx) => {
            if (!state.syncing && idx >= 0 && idx < FOLDER_POSITIONS.length) {
                settings.set_folder_order_position(FOLDER_POSITIONS[idx]);
            }
        },
    );
    sort_group.add(sm_row);
    sort_group.add(pos_row);

    const widgets = { sm_combo, pos_combo };
    for (const spec of SORTING_SWITCH_ROWS) {
        const [row, sw] = make_switch_row(
            spec.title, spec.subtitle, settings[spec.get](),
            (v) => { if (!state.syncing) settings[spec.set](v); },
        );
        sort_group.add(row);
        widgets[spec.id] = sw;
    }

    const reset_row = new Adw.ActionRow({
        title: 'Reset to Coral Defaults',
        subtitle: 'Restore Alphabetical A -> Z sorting, Smart Overflow Auto-Grouping (24 icons), and Coral Red border',
    });
    const reset_btn = new Gtk.Button({
        label: 'Reset Defaults', valign: Gtk.Align.CENTER, css_classes: ['destructive-action', 'pill'],
    });
    reset_btn.connect('clicked', () => settings.reset_defaults());
    reset_row.add_suffix(reset_btn);
    reset_row.activatable_widget = reset_btn;
    sort_group.add(reset_row);
    return [sort_group, widgets];
}

function resolve_app_label(app_id) {
    try {
        const info = GioUnix.DesktopAppInfo.new(app_id);
        const name = info?.get_display_name?.() || info?.get_name?.();
        if (name) return GLib.markup_escape_text(name, -1);
    } catch (_e) { /* fall back to raw desktop ID */ }
    return GLib.markup_escape_text(app_id, -1);
}

function build_excluded_group(settings) {
    const group = new Adw.PreferencesGroup({
        title: 'Excluded Apps',
        description: 'Apps kept at the top level of the App Grid and excluded from Coral auto-folders',
    });
    let rows = [];
    const rebuild = () => {
        for (const r of rows) group.remove(r);
        rows = [];
        const excluded = settings.excluded_from_auto_group();
        if (excluded.length === 0) {
            const empty = new Adw.ActionRow({
                title: 'No excluded apps',
                subtitle: 'Right-click an app in the App Grid and select Keep Out of Auto-Folders',
            });
            group.add(empty);
            rows.push(empty);
            return;
        }
        for (const app_id of excluded) {
            const row = new Adw.ActionRow({
                title: resolve_app_label(app_id),
                subtitle: GLib.markup_escape_text(app_id, -1),
            });
            const btn = new Gtk.Button({ label: 'Remove', valign: Gtk.Align.CENTER, css_classes: ['flat'] });
            btn.connect('clicked', () => {
                settings.set_excluded_from_auto_group(settings.excluded_from_auto_group().filter((id) => id !== app_id));
            });
            row.add_suffix(btn);
            group.add(row);
            rows.push(row);
        }
    };
    rebuild();
    return [group, rebuild];
}

function wire_grid_sync(ext_settings, settings, signals, widgets, state, rebuild_excluded) {
    const { ag_sw, mode_combo, cap_spin, cols_spin, rows_spin, sm_combo, pos_combo,
        sfc_sw, rev_sw, fav_sw, rst_sw, uni_sw } = widgets;
    const sync_grid = () => {
        if (state.syncing) return;
        state.syncing = true;
        try {
            const sw_pairs = [
                [ag_sw, 'auto_group_overflow'], [sfc_sw, 'sort_folder_contents'], [rev_sw, 'reverse_order'],
                [fav_sw, 'show_favorite_apps'], [rst_sw, 'reset_page_on_open'], [uni_sw, 'show_uninstall_in_menu'],
            ];
            for (const [sw, fn] of sw_pairs) if (sw.active !== settings[fn]()) sw.active = settings[fn]();
            for (const [sp, fn] of [
                [cap_spin, 'max_items_per_page'], [cols_spin, 'grid_columns'], [rows_spin, 'grid_rows'],
            ]) if (sp.get_value_as_int() !== settings[fn]()) sp.set_value(settings[fn]());
            for (const [cb, vals, fn] of [
                [mode_combo, AUTO_GROUP_MODES, 'auto_group_mode'],
                [sm_combo, SORT_MODES, 'sort_mode'],
                [pos_combo, FOLDER_POSITIONS, 'folder_order_position'],
            ]) {
                const idx = Math.max(0, vals.indexOf(settings[fn]()));
                if (cb.selected !== idx) cb.selected = idx;
            }
        } finally {
            state.syncing = false;
        }
    };
    const keys = [
        'auto-group-overflow', 'auto-group-mode', 'max-items-per-page', 'grid-columns', 'grid-rows',
        'sort-mode', 'folder-order-position', 'sort-folder-contents', 'reverse-order',
        'show-favorite-apps', 'reset-page-on-open', 'show-uninstall-in-menu',
    ];
    for (const k of keys) signals.push([ext_settings, ext_settings.connect(`changed::${k}`, sync_grid)]);
    signals.push([ext_settings, ext_settings.connect('changed::excluded-from-auto-group', rebuild_excluded)]);
}

export function build_grid_and_autogroups_page(ext_settings, settings, signals) {
    const page = new Adw.PreferencesPage({
        title: 'Grid & Auto-Groups',
        icon_name: 'view-app-grid-symbolic',
    });
    const state = { syncing: false };
    const [auto_group, auto_widgets] = build_auto_group_group(settings, state);
    const [sort_group, sort_widgets] = build_sorting_group(settings, state);
    const [excl_group, rebuild_excluded] = build_excluded_group(settings);
    page.add(auto_group);
    page.add(sort_group);
    page.add(excl_group);
    wire_grid_sync(ext_settings, settings, signals, { ...auto_widgets, ...sort_widgets }, state, rebuild_excluded);
    return page;
}
