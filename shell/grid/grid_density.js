// SPDX-License-Identifier: GPL-3.0-or-later
// App Grid custom column/row density manager and folder icon accent tint controller.

import { parse_rgba } from '../ui/settings/color.js';

function trigger_grid_relayout(grid) {
    const lm = grid.layout_manager;
    if (lm) {
        lm._pageWidth = 0;
        lm._pageHeight = 0;
    }
    grid.queue_relayout();
}

function clamp_dim(raw, max, fallback) {
    const val = Math.max(0, Math.min(max, Math.round(Number(raw) || 0)));
    return val > 0 ? Math.max(2, val) : fallback;
}

export function sync_grid_density(app_display, settings, reset = false) {
    const grid = app_display?._grid;
    if (!grid) return;
    const raw_cols = reset ? 0 : (settings?.grid_columns?.() ?? 0);
    const raw_rows = reset ? 0 : (settings?.grid_rows?.() ?? 0);
    const cols = Math.max(0, Math.min(12, Math.round(Number(raw_cols) || 0)));
    const rows = Math.max(0, Math.min(8, Math.round(Number(raw_rows) || 0)));
    const lm = grid.layout_manager;
    if (cols === 0 && rows === 0) {
        if (grid._coral_orig_grid_modes === undefined) return;
        grid._gridModes = grid._coral_orig_grid_modes;
        grid._currentMode = -1;
        const orig_cols = grid._coral_orig_cols;
        const orig_rows = grid._coral_orig_rows;
        delete grid._coral_orig_grid_modes;
        delete grid._coral_orig_mode;
        delete grid._coral_orig_cols;
        delete grid._coral_orig_rows;
        if (lm) {
            if (Number.isInteger(orig_cols) && orig_cols >= 2) lm.columns_per_page = orig_cols;
            if (Number.isInteger(orig_rows) && orig_rows >= 2) lm.rows_per_page = orig_rows;
        }
        const [w, h] = typeof grid.get_size === 'function' ? grid.get_size() : [0, 0];
        const pad = lm?.pagePadding;
        const avail_w = w - ((pad?.left ?? 0) + (pad?.right ?? 0));
        const avail_h = h - ((pad?.top ?? 0) + (pad?.bottom ?? 0));
        if (avail_w > 0 && avail_h > 0 && typeof grid._findBestModeForSize === 'function') {
            grid._findBestModeForSize(w, h);
        }
        trigger_grid_relayout(grid);
        return;
    }
    if (grid._coral_orig_grid_modes === undefined) {
        grid._coral_orig_grid_modes = Array.isArray(grid._gridModes) ? grid._gridModes.slice() : grid._gridModes;
        grid._coral_orig_mode = grid._currentMode;
        grid._coral_orig_cols = lm?.columns_per_page;
        grid._coral_orig_rows = lm?.rows_per_page;
    }
    const eff_cols = clamp_dim(cols, 12, 6);
    const eff_rows = clamp_dim(rows, 8, 4);
    const cur = grid._gridModes;
    const lm_ok = !lm || (lm.columns_per_page === eff_cols && lm.rows_per_page === eff_rows);
    if (Array.isArray(cur) && cur.length === 1 && cur[0]?.columns === eff_cols &&
        cur[0]?.rows === eff_rows && grid._currentMode === 0 && lm_ok) {
        return;
    }
    grid._gridModes = [{ columns: eff_cols, rows: eff_rows }];
    grid._currentMode = 0;
    if (lm) {
        lm.columns_per_page = eff_cols;
        lm.rows_per_page = eff_rows;
    }
    trigger_grid_relayout(grid);
}

export function sync_folder_icon_tints(app_display, settings, clear = false) {
    const folder_icons = app_display?._folderIcons;
    if (!Array.isArray(folder_icons)) return;
    const enabled = !clear && Boolean(settings?.tint_folder_icons?.());
    let css = '';
    if (enabled) {
        const rgba = parse_rgba(settings.border_color_rgba());
        css = `background-color: rgba(${rgba.red}, ${rgba.green}, ${rgba.blue}, 0.18);`;
    }
    for (let i = 0; i < folder_icons.length; i += 1) {
        const icon = folder_icons[i]?.icon;
        if (!icon || icon.is_destroyed?.()) continue;
        if (!enabled) {
            if (icon._coral_orig_style !== undefined) {
                icon.set_style(icon._coral_orig_style ?? null);
                delete icon._coral_orig_style;
            }
            delete icon._coral_applied_tint;
        } else {
            if (icon._coral_orig_style === undefined) {
                icon._coral_orig_style = icon.get_style();
            }
            if (icon._coral_applied_tint !== css) {
                icon.set_style(css);
                icon._coral_applied_tint = css;
            }
        }
    }
}
