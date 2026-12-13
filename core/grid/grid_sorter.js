// SPDX-License-Identifier: GPL-3.0-or-later
// Pure alphabetical and folder-position comparators for the GNOME Shell App Grid and App Folders.

export const MAX_GRID_APPS = 512;
export const MAX_COMPARISON_FOLDERS = 64;

const COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function alphabetical_compare(name_a, name_b, reverse = false) {
    const a = String(name_a ?? '');
    const b = String(name_b ?? '');
    const cmp = COLLATOR.compare(a, b);
    return reverse ? -cmp : cmp;
}

function resolve_item_id(item) {
    if (!item || typeof item !== 'object') return '';
    return typeof item.id === 'string' && item.id.length > 0 ? item.id : '';
}

function resolve_item_name(item) {
    if (!item || typeof item !== 'object') return '';
    if (typeof item.name === 'string' && item.name.length > 0) return item.name;
    return resolve_item_id(item);
}

function compare_items_by_mode(item_a, item_b, reverse, sort_ctx) {
    const name_a = resolve_item_name(item_a);
    const name_b = resolve_item_name(item_b);
    const mode = sort_ctx?.mode || 'alphabetical';
    if (mode === 'most-used' && typeof sort_ctx?.usage_compare === 'function') {
        const cmp = Number(sort_ctx.usage_compare(resolve_item_id(item_a), resolve_item_id(item_b))) || 0;
        if (cmp !== 0) return reverse ? -cmp : cmp;
    } else if (mode === 'recently-installed' && sort_ctx?.mtime_map instanceof Map) {
        const m_a = sort_ctx.mtime_map.get(resolve_item_id(item_a)) ?? 0;
        const m_b = sort_ctx.mtime_map.get(resolve_item_id(item_b)) ?? 0;
        if (m_a !== m_b) {
            const cmp = m_b - m_a;
            return reverse ? -cmp : cmp;
        }
    }
    return alphabetical_compare(name_a, name_b, reverse);
}

export function compare_grid_items(
    item_a,
    item_b,
    folder_position = 'alphabetical',
    folder_ids = [],
    reverse = false,
    sort_ctx = null,
) {
    const name_a = resolve_item_name(item_a);
    const name_b = resolve_item_name(item_b);
    const is_set = folder_ids instanceof Set;
    const is_arr = Array.isArray(folder_ids);
    if (folder_position === 'alphabetical' || (!is_set && !is_arr)) {
        return compare_items_by_mode(item_a, item_b, reverse, sort_ctx);
    }
    if ((is_set && folder_ids.size === 0) || (is_arr && folder_ids.length === 0)) {
        return compare_items_by_mode(item_a, item_b, reverse, sort_ctx);
    }

    const id_a = resolve_item_id(item_a);
    const id_b = resolve_item_id(item_b);
    let is_folder_a = false;
    let is_folder_b = false;
    if (is_set) {
        is_folder_a = folder_ids.has(id_a);
        is_folder_b = folder_ids.has(id_b);
    } else {
        const limit = Math.min(folder_ids.length, MAX_COMPARISON_FOLDERS);
        for (let i = 0; i < limit; i += 1) {
            if (folder_ids[i] === id_a) is_folder_a = true;
            if (folder_ids[i] === id_b) is_folder_b = true;
            if (is_folder_a && is_folder_b) break;
        }
    }

    if (is_folder_a === is_folder_b) {
        return is_folder_a
            ? alphabetical_compare(name_a, name_b, reverse)
            : compare_items_by_mode(item_a, item_b, reverse, sort_ctx);
    }
    if (folder_position === 'start') return is_folder_a ? -1 : 1;
    if (folder_position === 'end') return is_folder_a ? 1 : -1;
    return compare_items_by_mode(item_a, item_b, reverse, sort_ctx);
}

export function sort_desktop_ids_by_name(desktop_ids, lookup_name_fn, reverse = false) {
    if (!Array.isArray(desktop_ids) || desktop_ids.length === 0) return [];
    const limit = Math.min(desktop_ids.length, MAX_GRID_APPS);
    const pairs = [];
    for (let i = 0; i < limit; i += 1) {
        const id = String(desktop_ids[i] ?? '');
        if (id.length === 0) continue;
        let display_name = id;
        if (typeof lookup_name_fn === 'function') {
            const resolved = lookup_name_fn(id);
            if (typeof resolved === 'string' && resolved.trim().length > 0) {
                display_name = resolved;
            }
        }
        pairs.push({ id, name: display_name });
    }
    pairs.sort((a, b) => {
        const cmp = alphabetical_compare(a.name, b.name, reverse);
        return cmp !== 0 ? cmp : alphabetical_compare(a.id, b.id, reverse);
    });
    return pairs.map((entry) => entry.id);
}
