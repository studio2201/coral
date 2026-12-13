// SPDX-License-Identifier: GPL-3.0-or-later
// Synchronizes org.gnome.desktop.app-folders for overflow auto-grouping and alphabetical folder sorting.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { MAX_FOLDERS } from '../../core/grid/category_catalog.js';
import { plan_overflow_grouping } from '../../core/grid/auto_grouper.js';
import { sort_desktop_ids_by_name } from '../../core/grid/grid_sorter.js';
import {
    APP_FOLDERS_SCHEMA, arrays_equal, collect_loose_apps, extract_visible_apps, has_active_category_app,
    open_folder_settings, read_existing_folders, read_folder_cats, refresh_folder_state, reset_folder_keys,
} from './folder_store.js';

function write_folder_assignment(child, assignment, app_system, is_new_child, excl_set = null) {
    child.delay();
    let child_dirty = false;
    if (is_new_child || child.get_string('name').trim().length === 0) {
        if (child.is_writable('name')) {
            child.set_string('name', assignment.folder_name);
            child_dirty = true;
        }
        if (child.is_writable('translate')) {
            child.set_boolean('translate', false);
            child_dirty = true;
        }
    }
    const existing_apps = child.get_strv('apps');
    const excluded = child.get_strv('excluded-apps');
    const is_coral = assignment.folder_id.startsWith('coral-');
    const merged = is_coral
        ? existing_apps.filter((id) => app_system.lookup_app(id) !== null && !excl_set?.has(id))
        : existing_apps.slice();
    const added = [];
    for (let j = 0; j < assignment.added_app_ids.length; j += 1) {
        const app_id = assignment.added_app_ids[j];
        if (!excluded.includes(app_id) && !excl_set?.has(app_id) && !merged.includes(app_id)) {
            merged.push(app_id);
            added.push(app_id);
        }
    }
    if (!arrays_equal(existing_apps, merged) && child.is_writable('apps')) {
        child.set_value('apps', new GLib.Variant('as', merged));
        child_dirty = true;
    }
    child.apply();
    return { dirty: child_dirty, added };
}

function prune_excluded_from_folder(child, drop_set) {
    const apps = child.get_strv('apps');
    const next = apps.filter((id) => !drop_set.has(id));
    if (next.length === apps.length || !child.is_writable('apps')) return false;
    child.set_value('apps', new GLib.Variant('as', next));
    return true;
}

function prune_excluded_apps(folder_settings, coral_settings, excluded_ids, child_factory) {
    if (!Array.isArray(excluded_ids) || excluded_ids.length === 0) return false;
    const excl_set = new Set(excluded_ids);
    const ids = folder_settings.get_strv('folder-children').slice(0, MAX_FOLDERS);
    let changed = false;
    for (const fid of ids) {
        if (typeof fid !== 'string' || !fid.startsWith('coral-')) continue;
        try {
            if (prune_excluded_from_folder(open_folder_settings(fid, child_factory), excl_set)) changed = true;
        } catch (err) {
            console.warn(`[coral] Failed to prune excluded apps from '${fid}':`, err);
        }
    }
    if (!coral_settings) return changed;
    const merges = coral_settings.managed_folder_merges();
    let merges_dirty = false;
    for (const [fid, merged_ids] of Object.entries(merges)) {
        if (!fid || fid.startsWith('coral-') || !Array.isArray(merged_ids)) continue;
        const drop_ids = merged_ids.filter((id) => excl_set.has(id));
        if (drop_ids.length === 0) continue;
        try {
            if (prune_excluded_from_folder(open_folder_settings(fid, child_factory), new Set(drop_ids))) changed = true;
        } catch (err) {
            console.warn(`[coral] Failed to unmerge excluded apps from '${fid}':`, err);
        }
        const kept = merged_ids.filter((id) => !excl_set.has(id));
        if (kept.length > 0) merges[fid] = kept;
        else delete merges[fid];
        merges_dirty = true;
    }
    if (merges_dirty) coral_settings.set_managed_folder_merges(merges);
    return changed;
}

export function apply_auto_grouping_if_needed(
    folder_settings, app_system, favorite_ids_set, page_capacity,
    mode = 'overflow-only', child_factory = null, coral_settings = null, installed = null
) {
    if (!folder_settings || !app_system) return false;
    const excluded_ids = coral_settings ? coral_settings.excluded_from_auto_group() : [];
    let changed = prune_excluded_apps(folder_settings, coral_settings, excluded_ids, child_factory);
    const folders = read_existing_folders(folder_settings, child_factory);
    const visible = extract_visible_apps(installed ?? app_system.get_installed(), favorite_ids_set);
    const { folder_apps_set, category_folders } = refresh_folder_state(folders, app_system, visible, favorite_ids_set);
    const loose_apps = collect_loose_apps(visible, folder_apps_set, favorite_ids_set, category_folders);
    const plan = plan_overflow_grouping(loose_apps, folders, page_capacity, mode, excluded_ids);
    if (!plan.triggered || plan.assignments.length === 0) return changed;
    const excl_set = new Set(excluded_ids);
    const current_children = folder_settings.get_strv('folder-children');
    const next_children = current_children.slice();
    const merges = coral_settings ? coral_settings.managed_folder_merges() : {};
    let merges_dirty = false;
    for (let i = 0; i < plan.assignments.length; i += 1) {
        const assignment = plan.assignments[i];
        const child = open_folder_settings(assignment.folder_id, child_factory);
        const is_new_child = !next_children.includes(assignment.folder_id);
        if (is_new_child) next_children.push(assignment.folder_id);
        const res = write_folder_assignment(child, assignment, app_system, is_new_child, excl_set);
        if (res.dirty) changed = true;
        if (res.added.length > 0 && !assignment.folder_id.startsWith('coral-') && coral_settings) {
            const cur = Array.isArray(merges[assignment.folder_id]) ? merges[assignment.folder_id] : [];
            for (const aid of res.added) {
                if (!cur.includes(aid)) {
                    cur.push(aid);
                    merges_dirty = true;
                }
            }
            merges[assignment.folder_id] = cur;
        }
    }
    if (merges_dirty) coral_settings.set_managed_folder_merges(merges);
    if (!arrays_equal(current_children, next_children) && folder_settings.is_writable('folder-children')) {
        folder_settings.set_strv('folder-children', next_children);
        changed = true;
    }
    return changed;
}

export function sort_all_folders(folder_settings, app_system, reverse = false, child_factory = null, installed = null) {
    if (!folder_settings) return false;
    const raw_children = folder_settings.get_strv('folder-children');
    const folder_ids = raw_children.slice(0, MAX_FOLDERS);
    let installed_apps = installed;
    const lookup_name = (id) => (app_system?.lookup_app(id)?.get_name() || id);
    const kept_children = [];
    let changed = false;
    for (let i = 0; i < folder_ids.length; i += 1) {
        const id = folder_ids[i];
        const is_coral = typeof id === 'string' && id.startsWith('coral-');
        let child;
        let current;
        try {
            child = open_folder_settings(id, child_factory);
            current = child.get_strv('apps');
        } catch (err) {
            console.warn(`[coral] Failed to read folder '${id}' during sort:`, err);
            kept_children.push(id);
            continue;
        }
        const base = (app_system && is_coral)
            ? current.filter((app_id) => app_system.lookup_app(app_id) !== null)
            : current.slice();
        if (is_coral && app_system && base.length === 0) {
            if (!installed_apps) installed_apps = app_system.get_installed();
            if (!has_active_category_app(installed_apps, read_folder_cats(child), child.get_strv('excluded-apps'))) {
                reset_folder_keys(child);
                changed = true;
                continue;
            }
        }
        kept_children.push(id);
        const sorted = sort_desktop_ids_by_name(base, lookup_name, reverse);
        if (sorted.length === base.length && !arrays_equal(current, sorted) && child.is_writable('apps')) {
            child.set_value('apps', new GLib.Variant('as', sorted));
            changed = true;
        }
    }
    for (let i = MAX_FOLDERS; i < raw_children.length; i += 1) kept_children.push(raw_children[i]);
    if (!arrays_equal(raw_children, kept_children) && folder_settings.is_writable('folder-children')) {
        folder_settings.set_strv('folder-children', kept_children);
        changed = true;
    }
    return changed;
}

export function dissolve_coral_folders(folder_settings = null, child_factory = null, coral_settings = null) {
    const settings = folder_settings || new Gio.Settings({ schema_id: APP_FOLDERS_SCHEMA });
    const current = settings.get_strv('folder-children');
    const kept = [];
    let dissolved = 0;
    for (let i = 0; i < current.length; i += 1) {
        const id = current[i];
        if (typeof id === 'string' && id.startsWith('coral-')) {
            try {
                reset_folder_keys(open_folder_settings(id, child_factory));
            } catch (err) {
                console.warn(`[coral] Failed to reset dissolved folder '${id}':`, err);
            }
            dissolved += 1;
        } else {
            kept.push(id);
        }
    }
    if (dissolved > 0 && settings.is_writable('folder-children')) settings.set_strv('folder-children', kept);
    if (coral_settings) {
        for (const [fid, merged_ids] of Object.entries(coral_settings.managed_folder_merges())) {
            if (!fid || fid.startsWith('coral-') || !Array.isArray(merged_ids) || merged_ids.length === 0) continue;
            try {
                const child = open_folder_settings(fid, child_factory);
                const apps = child.get_strv('apps');
                const drop_set = new Set(merged_ids);
                const next = apps.filter((id) => !drop_set.has(id));
                if (next.length !== apps.length && child.is_writable('apps')) {
                    child.set_value('apps', new GLib.Variant('as', next));
                    dissolved += 1;
                }
            } catch (err) {
                console.warn(`[coral] Failed to unmerge apps from folder '${fid}':`, err);
            }
        }
        coral_settings.set_managed_folder_merges({});
    }
    Gio.Settings.sync();
    return dissolved;
}
