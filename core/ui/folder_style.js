// SPDX-License-Identifier: GPL-3.0-or-later
// Pure inline CSS builder for GNOME Shell App Folder popup dialog accent borders.

import { format_rgba, parse_rgba } from '../../shell/ui/settings/color.js';

export function build_folder_dialog_css(
    show_border, border_width, border_radius, border_color_rgba, pre_normalized = false,
) {
    if (!show_border) return '';
    const r = Math.max(0, Math.min(36, Math.round(Number(border_radius) || 0)));
    const w = Math.max(0, Math.min(8, Math.round(Number(border_width) || 0)));
    if (w === 0) return `border-radius: ${r}px;`;
    const color = pre_normalized ? border_color_rgba : format_rgba(parse_rgba(border_color_rgba));
    return `border: ${w}px solid ${color}; border-radius: ${r}px;`;
}

export function apply_folder_dialog_style(dialog, settings) {
    if (!dialog || !settings) return;
    if (!settings.show_folder_border()) {
        clear_folder_dialog_style(dialog);
        return;
    }
    const view_box = dialog._viewBox;
    if (!view_box) return;
    if (view_box._coral_orig_style === undefined) {
        view_box._coral_orig_style = view_box.get_style();
    }
    const css = build_folder_dialog_css(
        true,
        settings.border_width(),
        settings.border_radius(),
        settings.border_color_rgba(),
        true,
    );
    if (view_box._coral_applied_style !== css) {
        view_box.set_style(css);
        view_box._coral_applied_style = css;
        view_box.add_style_class_name('coral-folder-dialog');
    }
}

export function clear_folder_dialog_style(dialog) {
    const view_box = dialog?._viewBox;
    if (!view_box) return;
    if (view_box._coral_orig_style !== undefined) {
        view_box.set_style(view_box._coral_orig_style ?? null);
        delete view_box._coral_orig_style;
    }
    delete view_box._coral_applied_style;
    view_box.remove_style_class_name('coral-folder-dialog');
}
