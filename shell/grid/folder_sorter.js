// SPDX-License-Identifier: GPL-3.0-or-later
// Synchronizes org.gnome.desktop.app-folders for overflow auto-grouping and alphabetical folder sorting.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { MAX_FOLDERS, parse_desktop_categories, plan_overflow_grouping } from '../../core/grid/auto_grouper.js';
import { sort_desktop_ids_by_name } from '../../core/grid/grid_sorter.js';

export const APP_FOLDERS_SCHEMA = 'org.gnome.desktop.app-folders';
const FOLDER_CHILD_SCHEMA = 'org.gnome.desktop.app-folders.folder';
const FOLDER_BASE_PATH = '/org/gnome/desktop/app-folders/folders/';

function open_folder_settings(folder_id, child_factory = null) {
    if (typeof child_factory === 'function') return child_factory(folder_id);
    return Gio.Settings.new_with_path(FOLDER_CHILD_SCHEMA, `${FOLDER_BASE_PATH}${folder_id}/`);
}

function arrays_equal(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

function read_folder_cats(child) {
    try {
        if (!child.settings_schema || child.settings_schema.has_key('categories')) {
            return child.get_strv('categories');
        }
    } catch (_e) { /* ignore */ }
    return [];
}

function read_existing_folders(folder_settings, child_factory = null) {
    if (!folder_settings) return [];
    const ids = folder_settings.get_strv('folder-children').slice(0, MAX_FOLDERS);
    const result = [];
    for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        if (typeof id !== 'string' || id.length === 0) continue;
        try {
            const child = open_folder_settings(id, child_factory);
            const name = child.get_string('name');
            const apps = child.get_strv('apps');
            const excluded = child.get_strv('excluded-apps');
            const categories = read_folder_cats(child);
            result.push({ id, name, apps, excluded, categories, settings: child });
        } catch (_e) { /* ignore malformed relocatable folder */ }
    }
    return result;
}

function has_active_category_app(installed, cats, excluded) {
    if (!Array.isArray(cats) || cats.length === 0) return false;
    const cat_set = new Set(cats);
    const excl_set = new Set(Array.isArray(excluded) ? excluded : []);
    for (let i = 0; i < installed.length; i += 1) {
        const info = installed[i];
        let id = '';
        try { id = info.get_id(); } catch (_e) { continue; }
        if (!id || excl_set.has(id)) continue;
        const app_info = typeof info?.get_app_info === 'function' ? info.get_app_info() : info;
        if (typeof app_info?.should_show === 'function' && !app_info.should_show()) continue;
        const raw = typeof app_info?.get_categories === 'function' ? (app_info.get_categories() || '') : '';
        if (parse_desktop_categories(raw).some((t) => cat_set.has(t))) return true;
    }
    return false;
}

function reset_folder_keys(child) {
    try {
        if (typeof child.delay === 'function') child.delay();
        const keys = child.settings_schema ? child.settings_schema.list_keys() : ['apps', 'name', 'translate'];
        for (let k = 0; k < keys.length; k += 1) child.reset(keys[k]);
        if (typeof child.apply === 'function') child.apply();
    } catch (_e) { /* ignore */ }
}

function refresh_folder_state(folders, app_system, installed) {
    const folder_apps_set = new Set(), folder_cats_set = new Set();
    for (let i = 0; i < folders.length; i += 1) {
        const is_coral = folders[i].id.startsWith('coral-');
        const active_apps = is_coral
            ? folders[i].apps.filter((id) => app_system.lookup_app(id) !== null) : folders[i].apps;
        folders[i].apps = active_apps;
        for (let j = 0; j < active_apps.length; j += 1) folder_apps_set.add(active_apps[j]);
        const excluded = Array.isArray(folders[i].excluded) ? folders[i].excluded : [];
        const raw_cats = Array.isArray(folders[i].categories) ? folders[i].categories : [];
        const f_cats = has_active_category_app(installed, raw_cats, excluded) ? raw_cats : [];
        folders[i].categories = f_cats;
        for (let j = 0; j < f_cats.length; j += 1) folder_cats_set.add(f_cats[j]);
    }
    return { folder_apps_set, folder_cats_set };
}

function collect_loose_apps(installed, folder_apps_set, folder_cats_set, favorite_ids_set) {
    const loose_apps = [];
    for (let i = 0; i < installed.length; i += 1) {
        const info = installed[i];
        let id = '';
        try {
            id = info.get_id();
        } catch (_e) {
            continue;
        }
        if (!id || folder_apps_set.has(id)) continue;
        if (favorite_ids_set && favorite_ids_set.has(id)) continue;
        const app_info = typeof info.get_app_info === 'function' ? info.get_app_info() : info;
        if (typeof app_info?.should_show === 'function' && !app_info.should_show()) continue;
        const categories = typeof app_info?.get_categories === 'function' ? (app_info.get_categories() || '') : '';
        const tokens = parse_desktop_categories(categories);
        if (tokens.some((t) => folder_cats_set.has(t))) continue;
        loose_apps.push({ id, name: info.get_name() || id, categories });
    }
    return loose_apps;
}

function write_folder_assignment(child, assignment, app_system, is_new_child) {
    if (typeof child.delay === 'function') child.delay();
    let child_dirty = false;
    if (is_new_child || child.get_string('name').trim().length === 0) {
        if (child.is_writable('name')) { child.set_string('name', assignment.folder_name); child_dirty = true; }
        if (child.is_writable('translate')) { child.set_boolean('translate', false); child_dirty = true; }
    }
    const existing_apps = child.get_strv('apps'), excluded = child.get_strv('excluded-apps');
    const is_coral = assignment.folder_id.startsWith('coral-');
    const merged = is_coral ? existing_apps.filter((id) => app_system.lookup_app(id) !== null) : existing_apps.slice();
    const added = [];
    for (let j = 0; j < assignment.added_app_ids.length; j += 1) {
        const app_id = assignment.added_app_ids[j];
        if (!excluded.includes(app_id) && !merged.includes(app_id)) {
            merged.push(app_id); added.push(app_id);
        }
    }
    if (!arrays_equal(existing_apps, merged) && child.is_writable('apps')) {
        child.set_value('apps', new GLib.Variant('as', merged));
        child_dirty = true;
    }
    if (typeof child.apply === 'function') child.apply();
    return { dirty: child_dirty, added };
}

export function apply_auto_grouping_if_needed(
    folder_settings, app_system, favorite_ids_set, page_capacity,
    mode = 'overflow-only', child_factory = null, coral_settings = null,
) {
    if (!folder_settings || !app_system) return false;
    const folders = read_existing_folders(folder_settings, child_factory);
    const installed = app_system.get_installed ? app_system.get_installed() : [];
    const { folder_apps_set, folder_cats_set } = refresh_folder_state(folders, app_system, installed);
    const loose_apps = collect_loose_apps(installed, folder_apps_set, folder_cats_set, favorite_ids_set);
    const plan = plan_overflow_grouping(loose_apps, folders, page_capacity, mode);
    if (!plan.triggered || plan.assignments.length === 0) return false;
    const current_children = folder_settings.get_strv('folder-children');
    const next_children = current_children.slice();
    const merges = coral_settings?.managed_folder_merges?.() || {};
    let changed = false, merges_dirty = false;
    for (let i = 0; i < plan.assignments.length; i += 1) {
        const assignment = plan.assignments[i];
        const child = open_folder_settings(assignment.folder_id, child_factory);
        const is_new_child = !next_children.includes(assignment.folder_id);
        if (is_new_child) next_children.push(assignment.folder_id);
        const res = write_folder_assignment(child, assignment, app_system, is_new_child);
        if (res.dirty) changed = true;
        if (res.added.length > 0 && !assignment.folder_id.startsWith('coral-') && coral_settings) {
            const cur = Array.isArray(merges[assignment.folder_id]) ? merges[assignment.folder_id] : [];
            for (const aid of res.added) if (!cur.includes(aid)) { cur.push(aid); merges_dirty = true; }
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

export function sort_all_folders(folder_settings, app_system, reverse = false, child_factory = null) {
    if (!folder_settings) return false;
    const raw_children = folder_settings.get_strv('folder-children');
    const folder_ids = raw_children.slice(0, MAX_FOLDERS);
    const installed = app_system?.get_installed ? app_system.get_installed() : [];
    const lookup_name = (id) => (app_system?.lookup_app(id)?.get_name() || id);
    const kept_children = [];
    let changed = false;
    for (let i = 0; i < folder_ids.length; i += 1) {
        const id = folder_ids[i], is_coral = typeof id === 'string' && id.startsWith('coral-');
        let child, current, cats, excluded;
        try {
            child = open_folder_settings(id, child_factory);
            current = child.get_strv('apps'); cats = read_folder_cats(child); excluded = child.get_strv('excluded-apps');
        } catch (_e) { kept_children.push(id); continue; }
        const base = (app_system && is_coral)
            ? current.filter((app_id) => app_system.lookup_app(app_id) !== null) : current.slice();
        if (is_coral && app_system && base.length === 0 && !has_active_category_app(installed, cats, excluded)) {
            reset_folder_keys(child); changed = true; continue;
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
    const current = settings.get_strv('folder-children'), kept = [];
    let dissolved = 0;
    for (let i = 0; i < current.length; i += 1) {
        const id = current[i];
        if (typeof id === 'string' && id.startsWith('coral-')) {
            try { reset_folder_keys(open_folder_settings(id, child_factory)); } catch (_e) { /* ignore */ }
            dissolved += 1;
        } else { kept.push(id); }
    }
    if (dissolved > 0 && settings.is_writable('folder-children')) settings.set_strv('folder-children', kept);
    if (coral_settings) {
        for (const [fid, merged_ids] of Object.entries(coral_settings.managed_folder_merges())) {
            if (!fid || fid.startsWith('coral-') || !Array.isArray(merged_ids) || merged_ids.length === 0) continue;
            try {
                const child = open_folder_settings(fid, child_factory);
                const apps = child.get_strv('apps'), drop_set = new Set(merged_ids);
                const next = apps.filter((id) => !drop_set.has(id));
                if (next.length !== apps.length && child.is_writable('apps')) {
                    child.set_value('apps', new GLib.Variant('as', next));
                    dissolved += 1;
                }
            } catch (_e2) { /* ignore */ }
        }
        coral_settings.set_managed_folder_merges({});
    }
    return dissolved;
}
