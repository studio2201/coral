// SPDX-License-Identifier: GPL-3.0-or-later
// Pure application uninstall target classification and D-Bus payload builder.

/** Return true when a desktop file lives directly under the user applications dir (excluding Flatpak exports). */
export function is_user_local_desktop(desktop_filename, user_apps_dir) {
    if (typeof desktop_filename !== 'string' || typeof user_apps_dir !== 'string') return false;
    const clean_dir = user_apps_dir.replace(/\/+$/, '');
    if (!clean_dir || !desktop_filename) return false;
    if (desktop_filename.includes('/flatpak/exports/')) return false;
    return desktop_filename.startsWith(`${clean_dir}/`);
}

/** Classify an application's right-click uninstall target mode and menu label. */
export function classify_uninstall_target(app_id, desktop_filename, user_apps_dir, has_gnome_software) {
    if (typeof app_id !== 'string' || app_id.trim().length === 0) {
        return { mode: 'none', label: '' };
    }
    if (is_user_local_desktop(desktop_filename, user_apps_dir)) {
        return { mode: 'trash-desktop', label: 'Remove Launcher…', path: desktop_filename };
    }
    if (has_gnome_software) {
        return { mode: 'gnome-software', label: 'Uninstall…', app_id };
    }
    return { mode: 'none', label: '' };
}

/** Validate an application ID and return the [action, app_id] tuple for org.gtk.Actions.Activate. */
export function build_uninstall_dbus_params(app_id) {
    const clean_id = typeof app_id === 'string' ? app_id.trim() : '';
    if (!clean_id) return null;
    return ['uninstall', clean_id];
}
