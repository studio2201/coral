// SPDX-License-Identifier: GPL-3.0-or-later
// Data-driven GSettings wrapper for Coral App Grid, Smart Auto-Groups, and App Folder styling.

import { format_rgba, parse_rgba } from '../../../shell/ui/settings/color.js';

export const FOLDER_POSITIONS = Object.freeze(['alphabetical', 'start', 'end']);
export const AUTO_GROUP_MODES = Object.freeze(['overflow-only', 'all-categories']);
export const SORT_MODES = Object.freeze(['alphabetical', 'most-used', 'recently-installed']);

const SCHEMA_SPEC = Object.freeze({
    folder_order_position: Object.freeze({ key: 'folder-order-position',
        type: 'enum', values: FOLDER_POSITIONS, def: 'alphabetical' }),
    sort_folder_contents: Object.freeze({ key: 'sort-folder-contents', type: 'bool', def: true }),
    auto_group_overflow: Object.freeze({ key: 'auto-group-overflow', type: 'bool', def: true }),
    auto_group_mode: Object.freeze({ key: 'auto-group-mode', type: 'enum', values: AUTO_GROUP_MODES, def: 'overflow-only' }),
    max_items_per_page: Object.freeze({ key: 'max-items-per-page', type: 'int', min: 12, max: 48, def: 24 }),
    grid_columns: Object.freeze({ key: 'grid-columns', type: 'int', min: 0, max: 12, def: 0, min_nonzero: 2 }),
    grid_rows: Object.freeze({ key: 'grid-rows', type: 'int', min: 0, max: 8, def: 0, min_nonzero: 2 }),
    sort_mode: Object.freeze({ key: 'sort-mode', type: 'enum', values: SORT_MODES, def: 'alphabetical' }),
    excluded_from_auto_group: Object.freeze({
        key: 'excluded-from-auto-group', type: 'strv', def: Object.freeze([]),
    }),
    reverse_order: Object.freeze({ key: 'reverse-order', type: 'bool', def: false }),
    show_favorite_apps: Object.freeze({ key: 'show-favorite-apps', type: 'bool', def: false }),
    reset_page_on_open: Object.freeze({ key: 'reset-page-on-open', type: 'bool', def: true }),
    show_folder_border: Object.freeze({ key: 'show-folder-border', type: 'bool', def: true }),
    tint_folder_icons: Object.freeze({ key: 'tint-folder-icons', type: 'bool', def: false }),
    show_uninstall_in_menu: Object.freeze({ key: 'show-uninstall-in-menu', type: 'bool', def: true }),
    border_width: Object.freeze({ key: 'border-width', type: 'int', min: 0, max: 8, def: 2 }),
    border_radius: Object.freeze({ key: 'border-radius', type: 'int', min: 0, max: 36, def: 24 }),
    border_color_rgba: Object.freeze({ key: 'border-color-rgba', type: 'rgba', def: 'rgb(255,0,0)' }),
});

function clamp_int(v, min, max, fallback, min_nonzero = 0) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.max(min, Math.min(max, Math.round(n)));
    return clamped > 0 && clamped < min_nonzero ? min_nonzero : clamped;
}

export class ExtensionSettings {
    constructor(gio_settings) {
        this.gio = gio_settings;
        this._cache = new Map();
        this._changed_id = this.gio.connect('changed', (_s, key) => this._cache.delete(key));
    }

    destroy() {
        if (this._changed_id !== 0) {
            this.gio.disconnect(this._changed_id);
            this._changed_id = 0;
        }
        this._cache.clear();
    }

    _read(spec) {
        if (this._cache.has(spec.key)) {
            const cached = this._cache.get(spec.key);
            return spec.type === 'strv' ? cached.slice() : cached;
        }
        let val;
        if (spec.type === 'bool') {
            val = this.gio.get_boolean(spec.key);
        } else if (spec.type === 'int') {
            val = clamp_int(this.gio.get_int(spec.key), spec.min, spec.max, spec.def, spec.min_nonzero ?? 0);
        } else if (spec.type === 'enum') {
            const raw = this.gio.get_string(spec.key);
            val = spec.values.includes(raw) ? raw : spec.def;
        } else if (spec.type === 'strv') {
            const raw = this.gio.get_strv(spec.key);
            val = Object.freeze([...new Set(raw.filter((s) => typeof s === 'string' && s.length > 0))]);
        } else {
            val = format_rgba(parse_rgba(this.gio.get_string(spec.key)));
        }
        this._cache.set(spec.key, val);
        return spec.type === 'strv' ? val.slice() : val;
    }

    _write(spec, val) {
        const cur = this._read(spec);
        if (spec.type === 'bool') {
            const next = Boolean(val);
            if (cur !== next) this.gio.set_boolean(spec.key, next);
        } else if (spec.type === 'int') {
            const next = clamp_int(val, spec.min, spec.max, spec.def, spec.min_nonzero ?? 0);
            if (cur !== next) this.gio.set_int(spec.key, next);
        } else if (spec.type === 'enum') {
            const next = spec.values.includes(val) ? val : spec.def;
            if (cur !== next) this.gio.set_string(spec.key, next);
        } else if (spec.type === 'strv') {
            const next = Array.isArray(val)
                ? [...new Set(val.filter((s) => typeof s === 'string' && s.length > 0))]
                : [];
            const same = cur.length === next.length && cur.every((v, idx) => v === next[idx]);
            if (!same) this.gio.set_strv(spec.key, next);
        } else {
            const next = format_rgba(parse_rgba(val));
            if (cur !== next) this.gio.set_string(spec.key, next);
        }
    }

    managed_folder_merges() {
        try {
            const parsed = JSON.parse(this.gio.get_string('managed-folder-merges') || '{}');
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (_e) {
            return {};
        }
    }

    set_managed_folder_merges(map) {
        const clean = {};
        if (map && typeof map === 'object' && !Array.isArray(map)) {
            for (const [k, list] of Object.entries(map)) {
                if (typeof k === 'string' && k.length > 0 && Array.isArray(list)) {
                    const uniq = [...new Set(list.filter((id) => typeof id === 'string' && id.length > 0))];
                    if (uniq.length > 0) clean[k] = uniq;
                }
            }
        }
        const json = JSON.stringify(clean);
        if (this.gio.get_string('managed-folder-merges') !== json) {
            this.gio.set_string('managed-folder-merges', json);
        }
    }

    reset_defaults() {
        this.gio.delay();
        try {
            for (const spec of Object.values(SCHEMA_SPEC)) this.gio.reset(spec.key);
        } finally {
            this.gio.apply();
            this._cache.clear();
        }
    }
}

for (const [prop, spec] of Object.entries(SCHEMA_SPEC)) {
    ExtensionSettings.prototype[prop] = function () {
        return this._read(spec);
    };
    ExtensionSettings.prototype[`set_${prop}`] = function (v) {
        this._write(spec, v);
    };
}
