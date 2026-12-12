// SPDX-License-Identifier: GPL-3.0-or-later
// GTK4-safe org.gnome.desktop.app-folders reader, active-folder state tracker, and loose-app collector.

import Gio from 'gi://Gio';
import { MAX_FOLDERS, parse_desktop_categories } from '../../core/grid/category_catalog.js';

export const APP_FOLDERS_SCHEMA = 'org.gnome.desktop.app-folders';
const FOLDER_CHILD_SCHEMA = 'org.gnome.desktop.app-folders.folder';
const FOLDER_BASE_PATH = '/org/gnome/desktop/app-folders/folders/';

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
    try {
        if (!child.settings_schema || child.settings_schema.has_key('categories')) {
            return child.get_strv('categories');
        }
    } catch (err) {
        console.warn('[coral] Failed to read folder categories:', err);
    }
    return [];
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
            const name = child.get_string('name');
            const apps = child.get_strv('apps');
            const excluded = child.get_strv('excluded-apps');
            const categories = read_folder_cats(child);
            result.push({ id, name, apps, excluded, categories, settings: child });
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

export function has_active_category_app(installed, cats, excluded, favorite_ids_set = null) {
    if (!Array.isArray(cats) || cats.length === 0) return false;
    const cat_set = new Set(cats);
    const excl_set = new Set(Array.isArray(excluded) ? excluded : []);
    for (let i = 0; i < installed.length; i += 1) {
        const info = installed[i];
        const id = safe_app_id(info);
        if (!id || excl_set.has(id)) continue;
        if (favorite_ids_set && favorite_ids_set.has(id)) continue;
        const app_info = typeof info?.get_app_info === 'function' ? info.get_app_info() : info;
        if (typeof app_info?.should_show === 'function' && !app_info.should_show()) continue;
        const raw = typeof app_info?.get_categories === 'function' ? (app_info.get_categories() || '') : '';
        if (parse_desktop_categories(raw).some((t) => cat_set.has(t))) return true;
    }
    return false;
}

export function reset_folder_keys(child) {
    try {
        if (typeof child.delay === 'function') child.delay();
        const keys = child.settings_schema ? child.settings_schema.list_keys() : ['apps', 'name', 'translate'];
        for (let k = 0; k < keys.length; k += 1) child.reset(keys[k]);
        if (typeof child.apply === 'function') child.apply();
    } catch (err) {
        console.warn('[coral] Failed to reset folder keys:', err);
    }
}

export function refresh_folder_state(folders, app_system, installed, favorite_ids_set = null) {
    const folder_apps_set = new Set();
    const folder_cats_set = new Set();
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
        const f_cats = has_active_category_app(installed, raw_cats, excluded, favorite_ids_set) ? raw_cats : [];
        folders[i].categories = f_cats;
        if (f_cats.length > 0) {
            category_folders.push({ cat_set: new Set(f_cats), excl_set });
            for (let j = 0; j < f_cats.length; j += 1) folder_cats_set.add(f_cats[j]);
        }
    }
    return { folder_apps_set, folder_cats_set, category_folders };
}

export function collect_loose_apps(
    installed, folder_apps_set, folder_cats_set, favorite_ids_set, category_folders = null,
) {
    const loose_apps = [];
    const has_cat_rules = Array.isArray(category_folders);
    for (let i = 0; i < installed.length; i += 1) {
        const info = installed[i];
        const id = safe_app_id(info);
        if (!id || folder_apps_set.has(id)) continue;
        if (favorite_ids_set && favorite_ids_set.has(id)) continue;
        const app_info = typeof info.get_app_info === 'function' ? info.get_app_info() : info;
        if (typeof app_info?.should_show === 'function' && !app_info.should_show()) continue;
        const categories = typeof app_info?.get_categories === 'function' ? (app_info.get_categories() || '') : '';
        const tokens = parse_desktop_categories(categories);
        const in_cat_folder = has_cat_rules
            ? category_folders.some((f) => !f.excl_set.has(id) && tokens.some((t) => f.cat_set.has(t)))
            : Boolean(folder_cats_set && tokens.some((t) => folder_cats_set.has(t)));
        if (in_cat_folder) continue;
        loose_apps.push({ id, name: info.get_name() || id, categories });
    }
    return loose_apps;
}
