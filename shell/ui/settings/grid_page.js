// SPDX-License-Identifier: GPL-3.0-or-later
// Libadwaita Grid & Auto-Groups preferences page: overflow auto-grouping, sorting, and favorites.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { dissolve_coral_folders } from '../../grid/folder_sorter.js';
import { AUTO_GROUP_MODES, FOLDER_POSITIONS } from '../../../core/ui/settings/gsettings.js';
import { make_combo_row, make_spin_row, make_switch_row } from './prefs_pages.js';

function build_auto_group_group(settings, state) {
    const auto_group = new Adw.PreferencesGroup({
        title: 'Smart Auto-Group Overflow Page Prevention',
        description: 'Automatically sort loose apps into labeled category folders when icons exceed a single page',
    });

    const [ag_row, ag_sw] = make_switch_row(
        'Smart Auto-Group to Prevent Overflow Page',
        'Automatically group loose apps into labeled category folders when Page 1 fills up',
        settings.auto_group_overflow(),
        (v) => {
            if (!state.syncing) settings.set_auto_group_overflow(v);
        },
    );

    const mode_labels = [
        'Only When Needed to Stop Overflow Page (Default)',
        'Always Group All Categorizable Apps into Folders',
    ];
    const [mode_row, mode_combo] = make_combo_row(
        'Auto-Group Strategy',
        'Choose whether to create category folders only on page overflow or for all loose apps',
        mode_labels,
        AUTO_GROUP_MODES.indexOf(settings.auto_group_mode()),
        (idx) => {
            if (!state.syncing && idx >= 0 && idx < AUTO_GROUP_MODES.length) {
                settings.set_auto_group_mode(AUTO_GROUP_MODES[idx]);
            }
        },
    );

    const [cap_row, cap_spin] = make_spin_row(
        'Target Icons Per Page',
        'Single-page icon capacity before overflow auto-grouping triggers (12–48, default 24)',
        settings.max_items_per_page(), 12, 48, 2,
        (v) => {
            if (!state.syncing) settings.set_max_items_per_page(v);
        },
    );

    const dissolve_row = new Adw.ActionRow({
        title: 'Unpack Auto-Created Category Folders',
        subtitle: 'Dissolve auto-created coral-* folders and Coral-merged apps back into loose icons on the App Grid',
    });
    const dissolve_btn = new Gtk.Button({
        label: 'Unpack Auto-Groups',
        valign: Gtk.Align.CENTER,
    });
    dissolve_btn.connect('clicked', () => {
        try {
            if (settings.auto_group_overflow()) {
                settings.set_auto_group_overflow(false);
            }
            dissolve_coral_folders(null, null, settings);
        } catch (err) {
            console.error('[coral] Failed to dissolve auto-created folders:', err);
        }
    });
    dissolve_row.add_suffix(dissolve_btn);
    dissolve_row.activatable_widget = dissolve_btn;

    for (const r of [ag_row, mode_row, cap_row, dissolve_row]) auto_group.add(r);
    return [auto_group, { ag_sw, mode_combo, cap_spin }];
}

const SORTING_SWITCH_ROWS = Object.freeze([
    Object.freeze({
        id: 'sfc_sw',
        title: 'Sort Folder Contents Alphabetically',
        subtitle: 'Automatically sort the applications inside every App Folder in alphabetical order',
        get: 'sort_folder_contents',
        set: 'set_sort_folder_contents',
    }),
    Object.freeze({
        id: 'rev_sw',
        title: 'Reverse Alphabetical Order (Z -> A)',
        subtitle: 'Sort the App Grid and App Folder contents from Z to A instead of A to Z',
        get: 'reverse_order',
        set: 'set_reverse_order',
    }),
    Object.freeze({
        id: 'fav_sw',
        title: 'Show Pinned Favorites in App Grid',
        subtitle: 'Also display pinned dock/dash favorite applications inside the main alphabetical App Grid',
        get: 'show_favorite_apps',
        set: 'set_show_favorite_apps',
    }),
    Object.freeze({
        id: 'rst_sw',
        title: 'Always Open App Grid on First Page',
        subtitle: 'Reset the App Grid to Page 1 whenever the Overview App Grid is opened',
        get: 'reset_page_on_open',
        set: 'set_reset_page_on_open',
    }),
]);

function build_sorting_group(settings, state) {
    const sort_group = new Adw.PreferencesGroup({
        title: 'Alphabetical Ordering &amp; Favorites',
        description: 'Configure folder placement, folder-content sorting, reverse order, and favorite apps',
    });

    const pos_labels = [
        'Alphabetical — Mix Folders & Apps (Default)',
        'Start of Grid — Folders First',
        'End of Grid — Folders Last',
    ];
    const [pos_row, pos_combo] = make_combo_row(
        'Folder Placement',
        'Where App Folders appear relative to regular applications in the App Grid',
        pos_labels,
        FOLDER_POSITIONS.indexOf(settings.folder_order_position()),
        (idx) => {
            if (!state.syncing && idx >= 0 && idx < FOLDER_POSITIONS.length) {
                settings.set_folder_order_position(FOLDER_POSITIONS[idx]);
            }
        },
    );
    sort_group.add(pos_row);

    const widgets = { pos_combo };
    for (const spec of SORTING_SWITCH_ROWS) {
        const [row, sw] = make_switch_row(
            spec.title,
            spec.subtitle,
            settings[spec.get](),
            (v) => {
                if (!state.syncing) settings[spec.set](v);
            },
        );
        sort_group.add(row);
        widgets[spec.id] = sw;
    }

    const reset_row = new Adw.ActionRow({
        title: 'Reset to Coral Defaults',
        subtitle: 'Restore Alphabetical A -> Z sorting, Smart Overflow Auto-Grouping (24 icons), and Coral Red border',
    });
    const reset_btn = new Gtk.Button({
        label: 'Reset Defaults',
        valign: Gtk.Align.CENTER,
        css_classes: ['destructive-action', 'pill'],
    });
    reset_btn.connect('clicked', () => settings.reset_defaults());
    reset_row.add_suffix(reset_btn);
    reset_row.activatable_widget = reset_btn;

    sort_group.add(reset_row);
    return [sort_group, widgets];
}

function wire_grid_sync(ext_settings, settings, signals, widgets, state) {
    const { ag_sw, mode_combo, cap_spin, pos_combo, sfc_sw, rev_sw, fav_sw, rst_sw } = widgets;
    const sync_grid = () => {
        if (state.syncing) return;
        state.syncing = true;
        try {
            if (ag_sw.active !== settings.auto_group_overflow()) ag_sw.active = settings.auto_group_overflow();
            const m_idx = Math.max(0, AUTO_GROUP_MODES.indexOf(settings.auto_group_mode()));
            if (mode_combo.selected !== m_idx) mode_combo.selected = m_idx;
            if (cap_spin.get_value_as_int() !== settings.max_items_per_page()) {
                cap_spin.set_value(settings.max_items_per_page());
            }
            const p_idx = Math.max(0, FOLDER_POSITIONS.indexOf(settings.folder_order_position()));
            if (pos_combo.selected !== p_idx) pos_combo.selected = p_idx;
            if (sfc_sw.active !== settings.sort_folder_contents()) sfc_sw.active = settings.sort_folder_contents();
            if (rev_sw.active !== settings.reverse_order()) rev_sw.active = settings.reverse_order();
            if (fav_sw.active !== settings.show_favorite_apps()) fav_sw.active = settings.show_favorite_apps();
            if (rst_sw.active !== settings.reset_page_on_open()) rst_sw.active = settings.reset_page_on_open();
        } finally {
            state.syncing = false;
        }
    };
    const keys = [
        'auto-group-overflow', 'auto-group-mode', 'max-items-per-page', 'folder-order-position',
        'sort-folder-contents', 'reverse-order', 'show-favorite-apps', 'reset-page-on-open',
    ];
    for (const k of keys) {
        if (ext_settings.settings_schema?.has_key(k)) {
            signals.push([ext_settings, ext_settings.connect(`changed::${k}`, sync_grid)]);
        }
    }
}

export function build_grid_and_autogroups_page(ext_settings, settings, signals) {
    const page = new Adw.PreferencesPage({
        title: 'Grid & Auto-Groups',
        icon_name: 'view-app-grid-symbolic',
    });
    const state = { syncing: false };

    const [auto_group, auto_widgets] = build_auto_group_group(settings, state);
    page.add(auto_group);

    const [sort_group, sort_widgets] = build_sorting_group(settings, state);
    page.add(sort_group);

    wire_grid_sync(ext_settings, settings, signals, { ...auto_widgets, ...sort_widgets }, state);
    return page;
}
