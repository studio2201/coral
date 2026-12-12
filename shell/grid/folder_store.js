// SPDX-License-Identifier: GPL-3.0-or-later
// GTK4-safe org.gnome.desktop.app-folders reader, active-folder state tracker, and loose-app collector.

import Gio from 'gi://Gio';
import { MAX_FOLDERS, parse_desktop_categories } from '../../core/grid/category_catalog.js';

export const APP_FOLDERS_SCHEMA = 'org.gnome.desktop.app-folders';
const FOLDER_CHILD_SCHEMA = 'org.gnome.desktop.app-folders.folder';
const FOLDER_BASE_PATH = '/org/gnome/desktop/app-folders/folders/';

export function create_folder_cache(factory = null) {
    const map = new Map();
    const get = (id) => {
        let child = map.get(id);
        if (!child) {
            child = factory
                ? factory(id)
                : Gio.Settings.new_with_path(FOLDER_CHILD_SCHEMA, `${FOLDER_BASE_PATH}${id}/`);
            map.set(id, child);
        }
        return child;
    };
    get.map = map;
    get.prune = (valid_ids) => {
        const keep = valid_ids instanceof Set ? valid_ids : new Set(valid_ids);
        for (const id of map.keys()) {
            if (!keep.has(id)) map.delete(id);
        }
    };
    get.clear = () => map.clear();
    return get;
}

export function open_folder_settings(folder_id, child_factory = null) {
    if (typeof child_factory === 'function') return child_factory(folder_id);
    return Gio.Settings.new_with_path(FOLDER_CHILD_SCHEMA, `${FOLDER_BASE_PATH}${folder_id}/`);
}

export function arrays_equal(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

export function read_folder_cats(child) {
    return child.get_strv('categories');
}

export function read_existing_folders(folder_settings, child_factory = null) {
    if (!folder_settings) return [];
    const ids = folder_settings.get_strv('folder-children').slice(0, MAX_FOLDERS);
    const result = [];
    for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        if (typeof id !== 'string' || id.length === 0) continue;
        try {
            const child = open_folder_settings(id, child_factory);
            result.push({
                id,
                name: child.get_string('name'),
                apps: child.get_strv('apps'),
                excluded: child.get_strv('excluded-apps'),
                categories: read_folder_cats(child),
            });
        } catch (err) {
            console.warn(`[coral] Failed to read relocatable folder '${id}':`, err);
        }
    }
    return result;
}

function safe_app_id(info) {
    if (typeof info?.get_id !== 'function') return '';
    try {
        return info.get_id() || '';
    } catch (_e) {
        return '';
    }
}

export function extract_visible_apps(installed, favorite_ids_set = null) {
    const apps = [];
    for (let i = 0; i < installed.length; i += 1) {
        const info = installed[i];
        const id = safe_app_id(info);
        if (!id || (favorite_ids_set && favorite_ids_set.has(id))) continue;
        if (!info.should_show()) continue;
        apps.push({ id, categories: parse_desktop_categories(info.get_categories() || '') });
    }
    return apps;
}

const resolve_visible = (installed, favorite_ids_set) => (
    installed.length > 0 && Array.isArray(installed[0]?.categories)
        ? installed
        : extract_visible_apps(installed, favorite_ids_set)
);

export function has_active_category_app(installed, cats, excluded, favorite_ids_set = null) {
    if (!Array.isArray(cats) || cats.length === 0) return false;
    const cat_set = new Set(cats);
    const excl_set = new Set(Array.isArray(excluded) ? excluded : []);
    const pre_parsed = installed.length > 0 && Array.isArray(installed[0]?.categories);
    for (let i = 0; i < installed.length; i += 1) {
        const item = installed[i];
        const id = pre_parsed ? item.id : safe_app_id(item);
        if (!id || excl_set.has(id)) continue;
        if (favorite_ids_set && favorite_ids_set.has(id)) continue;
        if (!pre_parsed && !item.should_show()) continue;
        const tokens = pre_parsed ? item.categories : parse_desktop_categories(item.get_categories() || '');
        if (tokens.some((t) => cat_set.has(t))) return true;
    }
    return false;
}

export function reset_folder_keys(child) {
    try {
        child.delay();
        for (const key of child.settings_schema.list_keys()) child.reset(key);
        child.apply();
    } catch (err) {
        console.warn('[coral] Failed to reset folder keys:', err);
    }
}

export function refresh_folder_state(folders, app_system, installed, favorite_ids_set = null) {
    const visible = resolve_visible(installed, favorite_ids_set);
    const folder_apps_set = new Set();
    const category_folders = [];
    for (let i = 0; i < folders.length; i += 1) {
        const excluded = Array.isArray(folders[i].excluded) ? folders[i].excluded : [];
        const excl_set = new Set(excluded);
        const raw_apps = Array.isArray(folders[i].apps) ? folders[i].apps : [];
        const active_apps = raw_apps.filter((id) => (
            app_system.lookup_app(id) !== null &&
            !excl_set.has(id) &&
            !(favorite_ids_set && favorite_ids_set.has(id))
        ));
        folders[i].apps = active_apps;
        for (let j = 0; j < active_apps.length; j += 1) folder_apps_set.add(active_apps[j]);
        const raw_cats = Array.isArray(folders[i].categories) ? folders[i].categories : [];
        const f_cats = has_active_category_app(visible, raw_cats, excluded, favorite_ids_set) ? raw_cats : [];
        folders[i].categories = f_cats;
        if (f_cats.length > 0) category_folders.push({ cat_set: new Set(f_cats), excl_set });
    }
    return { folder_apps_set, category_folders };
}

export function collect_loose_apps(installed, folder_apps_set, favorite_ids_set, category_folders) {
    const apps = resolve_visible(installed, favorite_ids_set);
    const loose_apps = [];
    for (let i = 0; i < apps.length; i += 1) {
        const { id, categories } = apps[i];
        if (folder_apps_set.has(id)) continue;
        if (favorite_ids_set && favorite_ids_set.has(id)) continue;
        const in_cat = category_folders.some(
            (f) => !f.excl_set.has(id) && categories.some((t) => f.cat_set.has(t)),
        );
        if (!in_cat) loose_apps.push({ id, categories });
    }
    return loose_apps;
}
