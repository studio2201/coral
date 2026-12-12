// SPDX-License-Identifier: GPL-3.0-or-later
// Shared Libadwaita preferences row builders and accent border presets for the Coral preference pages.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

export const BORDER_PRESETS = Object.freeze([
    ['Gruvbox Amber', 'rgb(251,184,108)'],
    ['Kelp Emerald', 'rgb(46,194,126)'],
    ['Ocean Cyan', 'rgb(106,215,225)'],
    ['Coral Red', 'rgb(255,0,0)'],
]);

export function make_switch_row(title, subtitle, active, on_toggle) {
    const row = new Adw.ActionRow({ title, subtitle });
    const sw = new Gtk.Switch({ active: Boolean(active), valign: Gtk.Align.CENTER });
    sw.connect('notify::active', () => on_toggle(sw.active));
    row.add_suffix(sw);
    row.activatable_widget = sw;
    return [row, sw];
}

export function make_spin_row(title, subtitle, value, min, max, step, on_change) {
    const row = new Adw.ActionRow({ title, subtitle });
    const spin = Gtk.SpinButton.new_with_range(min, max, step);
    spin.set_value(value);
    spin.set_valign(Gtk.Align.CENTER);
    spin.connect('value-changed', () => on_change(spin.get_value_as_int()));
    row.add_suffix(spin);
    row.activatable_widget = spin;
    return [row, spin];
}

export function make_combo_row(title, subtitle, items, active_idx, on_change) {
    const safe_idx = active_idx >= 0 && active_idx < items.length ? active_idx : 0;
    const row = new Adw.ComboRow({
        title,
        subtitle,
        model: Gtk.StringList.new(items),
        selected: safe_idx,
    });
    row.connect('notify::selected', () => on_change(row.selected));
    return [row, row];
}
