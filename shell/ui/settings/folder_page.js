// SPDX-License-Identifier: GPL-3.0-or-later
// Libadwaita Folder Styling preferences page: App Folder popup accent borders and category reference.

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import { CATEGORY_BUCKETS } from '../../../core/grid/category_catalog.js';
import { format_rgba, parse_rgba, sync_color_across_suite, sync_geometry_across_suite } from './color.js';
import { BORDER_PRESETS, make_combo_row, make_spin_row, make_switch_row } from './prefs_pages.js';

function match_border_preset(color) {
    return BORDER_PRESETS.findIndex(([, c]) => format_rgba(parse_rgba(c)) === color);
}

function build_border_switch_row(settings, state) {
    return make_switch_row(
        'Show App Folder Accent Border',
        'Draw a high-contrast accent border ring around open App Folder popups',
        settings.show_folder_border(),
        (v) => {
            if (!state.syncing) settings.set_show_folder_border(v);
        },
    );
}

function build_color_row(settings, state) {
    const color_row = new Adw.ActionRow({
        title: 'Accent Border Color',
        subtitle: 'Pick a custom RGBA color or select a 1-click Kelp &amp; Reef preset below',
    });
    const rgba = new Gdk.RGBA();
    if (!rgba.parse(settings.border_color_rgba())) rgba.parse('rgb(255,0,0)');
    const dialog = new Gtk.ColorDialog({ with_alpha: true });
    const color_btn = new Gtk.ColorDialogButton({ dialog, rgba, valign: Gtk.Align.CENTER });
    color_btn.connect('notify::rgba', () => {
        if (!state.syncing) settings.set_border_color_rgba(color_btn.get_rgba().to_string());
    });
    color_row.add_suffix(color_btn);
    color_row.activatable_widget = color_btn;
    return [color_row, color_btn];
}

function build_preset_row(settings, color_btn, state) {
    const preset_labels = [...BORDER_PRESETS.map(([label]) => label), 'Custom Color'];
    const init_idx = match_border_preset(settings.border_color_rgba());
    return make_combo_row(
        'Quick Color Presets',
        'One-click color presets matching Kelp active window borders and Reef dock styling',
        preset_labels,
        init_idx >= 0 ? init_idx : BORDER_PRESETS.length,
        (idx) => {
            if (!state.syncing && idx >= 0 && idx < BORDER_PRESETS.length) {
                const css_color = BORDER_PRESETS[idx][1];
                settings.set_border_color_rgba(css_color);
                const next_rgba = new Gdk.RGBA();
                if (next_rgba.parse(css_color)) color_btn.set_rgba(next_rgba);
            }
        },
    );
}

function build_suite_sync_row(title, subtitle, btn_label, timer_name, on_sync, cleanups) {
    const sync_row = new Adw.ActionRow({ title, subtitle });
    const sync_btn = new Gtk.Button({ label: btn_label, valign: Gtk.Align.CENTER, css_classes: ['pill'] });
    let reset_id = 0;
    const cancel_timer = () => {
        if (reset_id !== 0) {
            GLib.Source.remove(reset_id);
            reset_id = 0;
            sync_btn.set_label(btn_label);
        }
    };
    sync_btn.connect('clicked', () => {
        cancel_timer();
        const count = on_sync();
        sync_btn.set_label(`Synced (${count})`);
        reset_id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
            reset_id = 0;
            sync_btn.set_label(btn_label);
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(reset_id, timer_name);
    });
    sync_row.connect('unmap', cancel_timer);
    sync_row.connect('destroy', cancel_timer);
    if (Array.isArray(cleanups)) cleanups.push(cancel_timer);
    sync_row.add_suffix(sync_btn);
    sync_row.activatable_widget = sync_btn;
    return sync_row;
}

function build_width_row(settings, state) {
    return make_spin_row(
        'Border Width (px)',
        'Thickness of the App Folder popup border ring (0–8 px, default 2 px)',
        settings.border_width(), 0, 8, 1,
        (v) => {
            if (!state.syncing) settings.set_border_width(v);
        },
    );
}

function build_radius_row(settings, state) {
    return make_spin_row(
        'Border Corner Radius (px)',
        'Corner rounding of the App Folder popup dialog (0–36 px, default 24 px)',
        settings.border_radius(), 0, 36, 2,
        (v) => {
            if (!state.syncing) settings.set_border_radius(v);
        },
    );
}

function build_category_reference_group() {
    const cat_group = new Adw.PreferencesGroup({
        title: 'Smart Auto-Group Category Reference',
        description: 'Freedesktop .desktop categories mapped by Coral when preventing App Grid overflow pages',
    });
    for (let i = 0; i < CATEGORY_BUCKETS.length; i += 1) {
        const b = CATEGORY_BUCKETS[i];
        const safe_title = b.label.replace(/&/g, '&amp;');
        const row = new Adw.ActionRow({
            title: safe_title,
            subtitle: `Matches: ${b.categories.slice(0, 5).join(', ')}`,
        });
        row.add_suffix(new Gtk.Label({
            label: b.coral_id,
            valign: Gtk.Align.CENTER,
            css_classes: ['dimmed', 'monospace'],
        }));
        cat_group.add(row);
    }
    return cat_group;
}

function wire_style_sync(ext_settings, settings, signals, widgets, state) {
    const { bdr_sw, tint_sw, color_btn, preset_combo, bw_spin, br_spin } = widgets;
    const sync_style = () => {
        if (state.syncing) return;
        state.syncing = true;
        try {
            if (bdr_sw.active !== settings.show_folder_border()) bdr_sw.active = settings.show_folder_border();
            if (tint_sw.active !== settings.tint_folder_icons()) tint_sw.active = settings.tint_folder_icons();
            if (bw_spin.get_value_as_int() !== settings.border_width()) bw_spin.set_value(settings.border_width());
            if (br_spin.get_value_as_int() !== settings.border_radius()) br_spin.set_value(settings.border_radius());
            const next_color = settings.border_color_rgba();
            const next_rgba = new Gdk.RGBA();
            if (next_rgba.parse(next_color) && !color_btn.get_rgba().equal(next_rgba)) color_btn.set_rgba(next_rgba);
            const next_idx = match_border_preset(next_color);
            const target_idx = next_idx >= 0 ? next_idx : BORDER_PRESETS.length;
            if (preset_combo.selected !== target_idx) preset_combo.selected = target_idx;
        } finally {
            state.syncing = false;
        }
    };
    const keys = [
        'show-folder-border', 'tint-folder-icons', 'border-width', 'border-radius', 'border-color-rgba',
    ];
    for (const k of keys) {
        signals.push([ext_settings, ext_settings.connect(`changed::${k}`, sync_style)]);
    }
}

export function build_folder_styling_page(ext_settings, settings, signals, cleanups = null) {
    const page = new Adw.PreferencesPage({
        title: 'Folder Styling',
        icon_name: 'folder-symbolic',
    });
    const state = { syncing: false };

    const style_group = new Adw.PreferencesGroup({
        title: 'App Folder Dialog Accent Border &amp; Presets',
        description: 'Style open App Folder popups in the GNOME Overview to match Kelp windows and the Reef dock pill',
    });

    const [bdr_row, bdr_sw] = build_border_switch_row(settings, state);
    const [tint_row, tint_sw] = make_switch_row(
        'Tint Folder Icons with Accent Color',
        'Apply a subtle 18% accent color background tint to App Folder icons on the grid',
        settings.tint_folder_icons(),
        (v) => {
            if (!state.syncing) settings.set_tint_folder_icons(v);
        },
    );
    const [color_row, color_btn] = build_color_row(settings, state);
    const [preset_row, preset_combo] = build_preset_row(settings, color_btn, state);
    const sync_row = build_suite_sync_row(
        'Sync Color Across Suite',
        'Apply this accent border color to all installed Studio 2201 extensions (Coral, Kelp, Reef, Seabed, Shoal)',
        'Sync Suite Color',
        '[coral] suite-sync-reset',
        () => sync_color_across_suite(settings.border_color_rgba()),
        cleanups,
    );
    const [bw_row, bw_spin] = build_width_row(settings, state);
    const [br_row, br_spin] = build_radius_row(settings, state);
    const geom_row = build_suite_sync_row(
        'Sync Border Geometry',
        'Apply this border width and corner radius across Coral, Kelp, Reef, and Seabed',
        'Sync Border Geometry',
        '[coral] suite-geom-sync-reset',
        () => sync_geometry_across_suite(ext_settings.get_int('border-width'), ext_settings.get_int('border-radius')),
        cleanups,
    );

    for (const r of [bdr_row, tint_row, color_row, preset_row, sync_row, bw_row, br_row, geom_row]) {
        style_group.add(r);
    }
    page.add(style_group);
    page.add(build_category_reference_group());

    wire_style_sync(
        ext_settings, settings, signals,
        { bdr_sw, tint_sw, color_btn, preset_combo, bw_spin, br_spin }, state,
    );
    return page;
}
