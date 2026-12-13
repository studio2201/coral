// SPDX-License-Identifier: GPL-3.0-or-later
// Architectural lint and refusal assertions: the shape ladder must hold.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const DECODER = new TextDecoder('utf-8');
const REPO_ROOT = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
const BANNED_STEMS = new Set([
    'util', 'utils', 'lib', 'helper', 'helpers', 'common', 'misc', 'shared', 'base', 'core', 'types', 'mod',
]);
const PAGE_MODULES = [
    'shell/ui/settings/prefs_pages.js', 'shell/ui/settings/folder_page.js',
    'shell/ui/settings/about_page.js', 'shell/ui/settings/grid_page.js',
];
const CODE_ROOTS = ['core', 'shell'].map((name) => GLib.build_filenamev([REPO_ROOT, name]));
const is_code = (file) => CODE_ROOTS.some((root) => file.startsWith(root + '/'));

function assert(cond, msg) {
    if (!cond) throw new Error(`Verification failed: ${msg}`);
}

function read_text(path) {
    const [ok, bytes] = GLib.file_get_contents(path);
    assert(ok, `failed to read ${path}`);
    return DECODER.decode(bytes);
}

function walk_repo(dir_path, js_files, dirs) {
    dirs.push(dir_path);
    const enumerator = Gio.File.new_for_path(dir_path).enumerate_children(
        'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null,
    );
    for (let info; (info = enumerator.next_file(null)) !== null;) {
        const name = info.get_name();
        if (name.startsWith('.') || name === 'dist' || name === 'target') continue;
        const full = GLib.build_filenamev([dir_path, name]);
        if (info.get_file_type() === Gio.FileType.DIRECTORY) walk_repo(full, js_files, dirs);
        else if (name.endsWith('.js')) js_files.push(full);
    }
    enumerator.close(null);
}

function verify_page_rules_and_lint(js_files, dirs) {
    assert(js_files.length <= 32, `page budget exceeded: ${js_files.length} .js pages (max 32)`);
    const legacy = [
        'imports.gi', 'imports.ui', 'imports.misc', 'ExtensionUtils',
        'Meta.LaterType', 'Clutter.Container', 'add_actor', 'remove_actor', 'new String(',
    ];
    for (const file of js_files) {
        const content = read_text(file);
        const lines = content.endsWith('\n') ? content.slice(0, -1).split('\n') : content.split('\n');
        assert(
            lines.length >= 16 && lines.length <= 256,
            `Page Rule violation: ${file} has ${lines.length} lines (16..=256)`,
        );
        assert(lines[0] === '// SPDX-License-Identifier: GPL-3.0-or-later', `Missing SPDX header in ${file}`);
        assert(
            lines[1].startsWith('// ') && lines[1].length >= 12,
            `Missing concise module description on line 2 of ${file}`,
        );
        if (is_code(file)) {
            for (const sym of legacy) {
                assert(!content.includes(sym), `Forbidden legacy symbol '${sym}' in ${file}`);
            }
            const stripped = lines.map((l) => l.split('//')[0]).join('\n');
            assert(!/St\.BoxLayout\s*\(\s*\{[^}]*\bvertical\s*:/s.test(stripped), `Forbidden vertical: in ${file}`);
        }
        for (let idx = 0; idx < lines.length; idx += 1) {
            const raw = lines[idx];
            const ln = idx + 1;
            const code = raw.split('//')[0];
            assert(raw.length <= 128, `Line ${ln} of ${file} exceeds 128 chars (${raw.length})`);
            if (!is_code(file)) continue;
            assert(!code.includes('.is_destroyed'), `Forbidden .is_destroyed in ${file}:${ln}`);
            assert(
                !code.trimStart().startsWith('var ') && !code.includes(' var ') && !code.includes('(var '),
                `Forbidden var in ${file}:${ln}`,
            );
            for (let i = 0; i < code.length - 1; i += 1) {
                const prev = i > 0 ? code[i - 1] : '';
                const prev_eq = prev === '=' || prev === '!' || prev === '<' || prev === '>';
                const next_eq = i + 2 < code.length && code[i + 2] === '=';
                assert(!(code[i] === '=' && code[i + 1] === '=' && !prev_eq && !next_eq), `Loose == in ${file}:${ln}`);
                assert(!(code[i] === '!' && code[i + 1] === '=' && !next_eq), `Loose != in ${file}:${ln}`);
            }
        }
    }
    verify_dir_density(dirs);
}

function verify_dir_density(dirs) {
    for (const dir_path of dirs) {
        const enumerator = Gio.File.new_for_path(dir_path).enumerate_children(
            'standard::name', Gio.FileQueryInfoFlags.NONE, null,
        );
        const visible = [];
        for (let info; (info = enumerator.next_file(null)) !== null;) {
            const name = info.get_name();
            if (!name.startsWith('.') && name !== 'dist' && name !== 'target') visible.push(name);
        }
        enumerator.close(null);
        assert(
            visible.length <= 8,
            `Directory density violation: ${dir_path} has ${visible.length} visible entries (max 8)`,
        );
        for (const name of visible) {
            if (dir_path === REPO_ROOT && name === 'core') continue;
            const stem = (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name).toLowerCase();
            assert(!BANNED_STEMS.has(stem), `Banned generic name '${name}' in ${dir_path}`);
        }
    }
}

function verify_boundaries_and_invariants() {
    const shared = [
        'shell/prefs.js', 'core/grid/grid_sorter.js', 'core/grid/category_catalog.js',
        'core/grid/auto_grouper.js', 'core/grid/grid_reconciler.js',
        'shell/grid/folder_store.js', 'shell/grid/folder_sorter.js',
        'core/ui/folder_style.js', 'core/ui/app_uninstall.js', 'core/ui/settings/gsettings.js',
        'shell/ui/settings/color.js', 'shell/ui/settings/prefs_pages.js', 'shell/ui/settings/folder_page.js',
        'shell/ui/settings/about_page.js', 'shell/ui/settings/grid_page.js',
    ];
    const app_uninstall_src = read_text(GLib.build_filenamev([REPO_ROOT, 'core/ui/app_uninstall.js']));
    assert(!app_uninstall_src.includes('gi://'), 'core/ui/app_uninstall.js must have zero GI imports');
    const compositor_only = ['gi://Meta', 'gi://Clutter', 'gi://St', 'gi://Shell', 'resource:///org/gnome/shell/'];
    for (const rel of shared) {
        for (const raw of read_text(GLib.build_filenamev([REPO_ROOT, rel])).split('\n')) {
            const code = raw.split('//')[0];
            for (const sym of compositor_only) {
                assert(!code.includes(sym), `Process-boundary violation: ${rel} imports '${sym}'`);
            }
        }
    }
    const check_files = [
        'shell/extension.js', 'shell/prefs.js', 'shell/ui/settings/prefs_pages.js',
        'shell/grid/grid_manager.js', 'core/grid/grid_sorter.js', 'core/grid/category_catalog.js',
        'core/grid/auto_grouper.js', 'core/grid/grid_reconciler.js',
        'shell/grid/folder_store.js', 'shell/grid/folder_sorter.js',
        'shell/grid/grid_redisplay.js', 'shell/grid/app_menu_patch.js', 'metadata.json',
        'shell/schemas/org.gnome.shell.extensions.coral.gschema.xml',
        'shell/ui/settings/folder_page.js', 'shell/ui/settings/about_page.js',
        'shell/ui/settings/grid_page.js',
    ];
    const combined = check_files.map((rel) => read_text(GLib.build_filenamev([REPO_ROOT, rel]))).join('\n');
    const reqs = [
        'export default class CoralExtension extends Extension', 'this.manager.destroy()',
        'fillPreferencesWindow(window)', 'Adw.PreferencesPage', 'close-request',
        'Star Coral on GitHub', 'Tuition, Not Coffee — Help send my daughter to college',
        'https://ubermetroid.github.io/tuition-not-coffee',
        'Derived from Alphabetical App Grid by Stuart Hayhurst',
        '[coral] reorder-grid', 'this._injection_manager.clear()', 'dissolve_coral_folders',
        '"51"', '"settings-schema": "org.gnome.shell.extensions.coral"',
        'name="auto-group-overflow"', 'name="folder-order-position"', 'name="show-uninstall-in-menu"', '1.11.3',
        '"name": "Studio 2201: Coral (App Grid)"', 'Sync Color Across Suite', 'sync_color_across_suite',
        'this.unload_theme()', 'load_stylesheet(file)', 'Support &amp; Community', 'org.freedesktop.Flatpak.SystemHelper',
        'build_folder_styling_page', 'build_about_page', 'build_grid_and_autogroups_page',
        'AppDisplay.FolderView.prototype', '_onDragBegin', '_coral_redisplaying', 'dedupe_loaded_apps', 'RunTriggers',
    ];
    for (const req of reqs) assert(combined.includes(req), `Missing invariant: ${req}`);
    assert(!combined.includes('Rust installer') && !combined.includes('cargo install'), 'No Rust CLI reference');
    const app_menu_src = read_text(GLib.build_filenamev([REPO_ROOT, 'shell/grid/app_menu_patch.js']));
    const redisp_src = read_text(GLib.build_filenamev([REPO_ROOT, 'shell/grid/grid_redisplay.js']));
    assert(app_menu_src.includes('Allow in Auto-Folders') && !app_menu_src.includes('Ornament.NONE') &&
        redisp_src.includes('reset_grid_after_uninstall') && redisp_src.includes('prune_pending_removed'),
    'app menu item alignment & uninstall grid reset');
    for (const rel of PAGE_MODULES) {
        const source = read_text(GLib.build_filenamev([REPO_ROOT, rel]));
        assert(
            !/new Gtk\.Label\(\{[^}]*&amp;/s.test(source),
            `Gtk.Label must not contain raw &amp; without use_markup: ${rel}`,
        );
    }
    const prefs_entry = read_text(GLib.build_filenamev([REPO_ROOT, 'shell/prefs.js']));
    for (const rel of ['about_page.js', 'folder_page.js', 'grid_page.js']) {
        assert(prefs_entry.includes(rel), `shell/prefs.js must wire the ${rel} preferences module`);
    }
}

function verify_installed_layout() {
    const dist = GLib.build_filenamev([REPO_ROOT, 'dist']);
    if (!Gio.File.new_for_path(dist).query_exists(null)) return;
    const pattern = /(?:from|import\()\s*['"](\.[^'"]+)['"]/g;
    const stack = [dist];
    while (stack.length > 0) {
        const dir = stack.pop();
        const enumerator = Gio.File.new_for_path(dir).enumerate_children(
            'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null,
        );
        for (let info; (info = enumerator.next_file(null)) !== null;) {
            const name = info.get_name();
            if (name.startsWith('.')) continue;
            const full = GLib.build_filenamev([dir, name]);
            if (info.get_file_type() === Gio.FileType.DIRECTORY) {
                stack.push(full);
                continue;
            }
            if (!name.endsWith('.js')) continue;
            for (const match of read_text(full).matchAll(pattern)) {
                const target = Gio.File.new_for_path(full).get_parent().resolve_relative_path(match[1]);
                assert(
                    target.query_exists(null),
                    'the installed layout does not resolve ' + match[1] + ' from ' + name,
                );
            }
        }
        enumerator.close(null);
    }
}

const js_files = [];
const dirs = [];
walk_repo(REPO_ROOT, js_files, dirs);
verify_page_rules_and_lint(js_files, dirs);
verify_boundaries_and_invariants();
verify_installed_layout();
print(`OK: verified ${js_files.length} JS pages across ${dirs.length} directories against the shape ladder.`);
