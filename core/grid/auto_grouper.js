// SPDX-License-Identifier: GPL-3.0-or-later
// Greedy overflow-page prevention planner for grouping loose apps into category folders.

import { MAX_FOLDERS, classify_app_category } from './category_catalog.js';
import { MAX_GRID_APPS } from './grid_sorter.js';

function find_existing_folder_for_bucket(bucket, existing_folders) {
    if (!Array.isArray(existing_folders)) return null;
    const limit = Math.min(existing_folders.length, MAX_FOLDERS);
    for (let i = 0; i < limit; i += 1) {
        const folder = existing_folders[i];
        if (!folder || typeof folder.id !== 'string') continue;
        const id_lower = folder.id.trim().toLowerCase();
        const name_lower = String(folder.name ?? '').trim().toLowerCase();
        if (id_lower === bucket.coral_id || id_lower === bucket.key || bucket.aliases.includes(id_lower)) {
            return folder;
        }
        if (name_lower.length > 0 && bucket.aliases.includes(name_lower)) {
            return folder;
        }
    }
    return null;
}

function dedupe_unique_apps(safe_apps) {
    const unique_apps = [];
    const seen_app_ids = new Set();
    for (let i = 0; i < safe_apps.length; i += 1) {
        const app = safe_apps[i];
        if (!app || typeof app.id !== 'string' || app.id.length === 0 || seen_app_ids.has(app.id)) continue;
        seen_app_ids.add(app.id);
        unique_apps.push(app);
    }
    return unique_apps;
}

function select_active_folders(safe_folders) {
    return safe_folders.filter(
        (f) => (Array.isArray(f?.apps) && f.apps.length > 0) || (Array.isArray(f?.categories) && f.categories.length > 0),
    );
}

function group_apps_by_bucket(unique_apps) {
    const grouped_by_key = new Map();
    for (let i = 0; i < unique_apps.length; i += 1) {
        const app = unique_apps[i];
        const bucket = classify_app_category(app.categories);
        if (!bucket) continue;
        if (!grouped_by_key.has(bucket.key)) grouped_by_key.set(bucket.key, { bucket, app_ids: [] });
        grouped_by_key.get(bucket.key).app_ids.push(app.id);
    }
    return grouped_by_key;
}

function build_grouping_candidates(grouped_by_key, safe_folders) {
    const candidates = [];
    for (const { bucket, app_ids } of grouped_by_key.values()) {
        const existing = find_existing_folder_for_bucket(bucket, safe_folders);
        const excl_set = new Set(Array.isArray(existing?.excluded) ? existing.excluded : []);
        const eligible_ids = excl_set.size > 0 ? app_ids.filter((id) => !excl_set.has(id)) : app_ids;
        if (eligible_ids.length === 0) continue;
        const existing_has_apps = Boolean(
            existing && (
                (Array.isArray(existing.apps) && existing.apps.length > 0) ||
                (Array.isArray(existing.categories) && existing.categories.length > 0)
            ),
        );
        const saved_slots = existing_has_apps ? eligible_ids.length : eligible_ids.length - 1;
        if (saved_slots >= 1) {
            candidates.push({ bucket, existing, existing_has_apps, app_ids: eligible_ids, saved_slots });
        }
    }
    return candidates;
}

function sort_candidates_by_savings(candidates) {
    candidates.sort((a, b) => {
        if (b.saved_slots !== a.saved_slots) return b.saved_slots - a.saved_slots;
        if (a.existing_has_apps !== b.existing_has_apps) return a.existing_has_apps ? -1 : 1;
        return b.app_ids.length - a.app_ids.length;
    });
    return candidates;
}

function build_assignments(candidates, mode, capacity, top_level_count) {
    const assignments = [];
    let remaining = top_level_count;
    for (let i = 0; i < candidates.length; i += 1) {
        if (mode !== 'all-categories' && remaining <= capacity) break;
        const c = candidates[i];
        assignments.push({
            folder_id: c.existing ? c.existing.id : c.bucket.coral_id,
            folder_name: c.existing && c.existing.name ? c.existing.name : c.bucket.label,
            added_app_ids: c.app_ids,
            saved_slots: c.saved_slots,
        });
        remaining -= c.saved_slots;
    }
    return { assignments, remaining };
}

export function resolve_page_capacity(max_items_per_page, grid_columns = 0, grid_rows = 0) {
    const cols = Math.max(0, Math.min(12, Math.round(Number(grid_columns) || 0)));
    const rows = Math.max(0, Math.min(8, Math.round(Number(grid_rows) || 0)));
    if (cols > 0 || rows > 0) {
        const eff_cols = cols > 0 ? Math.max(2, cols) : 6;
        const eff_rows = rows > 0 ? Math.max(2, rows) : 4;
        return eff_cols * eff_rows;
    }
    return Math.max(12, Math.min(48, Math.round(Number(max_items_per_page) || 24)));
}

export function plan_overflow_grouping(
    loose_apps,
    existing_folders = [],
    page_capacity = 24,
    mode = 'overflow-only',
    excluded_app_ids = [],
) {
    const safe_apps = Array.isArray(loose_apps) ? loose_apps.slice(0, MAX_GRID_APPS) : [];
    const safe_folders = Array.isArray(existing_folders) ? existing_folders.slice(0, MAX_FOLDERS) : [];
    const capacity = Math.max(1, Math.min(96, Math.round(Number(page_capacity) || 24)));
    const unique_apps = dedupe_unique_apps(safe_apps);
    const active_folders = select_active_folders(safe_folders);
    const top_level_count = unique_apps.length + active_folders.length;

    if (mode !== 'all-categories' && top_level_count <= capacity) {
        return {
            triggered: false,
            initial_top_level: top_level_count,
            final_top_level: top_level_count,
            assignments: [],
        };
    }

    const excl_set = new Set(Array.isArray(excluded_app_ids) ? excluded_app_ids : []);
    const groupable_apps = excl_set.size > 0
        ? unique_apps.filter((app) => !excl_set.has(app.id))
        : unique_apps;
    const grouped_by_key = group_apps_by_bucket(groupable_apps);
    const candidates = sort_candidates_by_savings(build_grouping_candidates(grouped_by_key, safe_folders));
    const planned = build_assignments(candidates, mode, capacity, top_level_count);

    return {
        triggered: planned.assignments.length > 0,
        initial_top_level: top_level_count,
        final_top_level: planned.remaining,
        assignments: planned.assignments,
    };
}
