// SPDX-License-Identifier: GPL-3.0-or-later
// Pure application uninstall target classification, Flatpak ref parsing, and D-Bus payload builders.

const REF_PART_RE = /^[A-Za-z0-9._-]+$/;
const is_safe_part = (s) => Boolean(s) && !s.startsWith('-') && !s.startsWith('.') && !s.endsWith('.')
    && !s.includes('..') && REF_PART_RE.test(s);

/** Return true when a desktop file lives directly under the user applications dir (excluding Flatpak exports). */
export function is_user_local_desktop(desktop_filename, user_apps_dir) {
    if (typeof desktop_filename !== 'string' || typeof user_apps_dir !== 'string') return false;
    const clean_dir = user_apps_dir.replace(/\/+$/, '');
    if (!clean_dir || !desktop_filename) return false;
    if (desktop_filename.includes('/flatpak/exports/')) return false;
    return desktop_filename.startsWith(`${clean_dir}/`);
}

function extract_exec_app_id(exec_line) {
    if (typeof exec_line !== 'string') return '';
    const match = /\bflatpak\s+run\b(.*)$/.exec(exec_line);
    if (!match) return '';
    for (const raw of match[1].trim().split(/\s+/)) {
        if (!raw || raw.startsWith('-') || raw.startsWith('@') || raw.startsWith('%')) continue;
        return raw.split('/')[0];
    }
    return '';
}

/** Parse and validate a system or user Flatpak export desktop entry into an `app/<id>/<arch>/<branch>` ref. */
export function parse_flatpak_ref(desktop_filename, x_flatpak = '', exec_line = '', user_data_dir = '') {
    if (typeof desktop_filename !== 'string' || !desktop_filename.includes('/flatpak/exports/')) return null;
    const clean_data = typeof user_data_dir === 'string' ? user_data_dir.replace(/\/+$/, '') : '';
    const is_user = Boolean(clean_data && desktop_filename.startsWith(`${clean_data}/flatpak/exports/`));
    const trimmed_fp = typeof x_flatpak === 'string' ? x_flatpak.trim() : '';
    const id = trimmed_fp || extract_exec_app_id(exec_line);
    if (!is_safe_part(id) || !id.includes('.')) return null;
    const exec_str = typeof exec_line === 'string' ? exec_line : '';
    const branch = (/--branch=([^\s'"]+)/.exec(exec_str)?.[1] ?? 'stable').trim();
    const arch = (/--arch=([^\s'"]+)/.exec(exec_str)?.[1] ?? '').trim();
    if (!is_safe_part(branch) || !is_safe_part(arch)) return null;
    return { scope: is_user ? 'user' : 'system', app_id: id, arch, branch, ref: `app/${id}/${arch}/${branch}` };
}

/** Classify an application's right-click uninstall target mode and menu label. */
export function classify_uninstall_target(
    app_id, desktop_filename, user_apps_dir, has_gnome_software, env = {},
) {
    const { x_flatpak = '', exec_line = '', user_data_dir = '', usr_readonly = false } = env || {};
    if (typeof app_id !== 'string' || app_id.trim().length === 0) return { mode: 'none', label: '' };
    if (is_user_local_desktop(desktop_filename, user_apps_dir)) {
        return { mode: 'trash-desktop', label: 'Remove Launcher…', path: desktop_filename };
    }
    const fp = parse_flatpak_ref(desktop_filename, x_flatpak, exec_line, user_data_dir);
    if (fp?.scope === 'system') {
        return { mode: 'flatpak-system', label: 'Uninstall…', ref: fp.ref, flatpak_id: fp.app_id };
    }
    if (fp?.scope === 'user' && has_gnome_software) {
        return { mode: 'gnome-software', label: 'Uninstall in Software…', app_id };
    }
    if (!fp && !usr_readonly && has_gnome_software) {
        return { mode: 'gnome-software', label: 'Uninstall in Software…', app_id };
    }
    return { mode: 'none', label: '' };
}

/** Validate an application ID and return the ['details', [app_id, '']] payload for org.gtk.Actions.Activate. */
export function build_software_details_params(app_id) {
    const clean_id = typeof app_id === 'string' ? app_id.trim() : '';
    if (!clean_id) return null;
    return ['details', [clean_id, '']];
}
