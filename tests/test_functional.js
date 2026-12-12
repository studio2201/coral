// SPDX-License-Identifier: GPL-3.0-or-later
// Headless behavioural test suite: the extension logic must keep working.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {
    CATEGORY_BUCKETS, MAX_FOLDERS, classify_app_category, parse_desktop_categories, plan_overflow_grouping,
} from '../core/grid/auto_grouper.js';
import { apply_auto_grouping_if_needed, dissolve_coral_folders, sort_all_folders } from '../shell/grid/folder_sorter.js';
import { MAX_GRID_APPS, alphabetical_compare, compare_grid_items, sort_desktop_ids_by_name } from '../core/grid/grid_sorter.js';
import { build_folder_dialog_css } from '../core/ui/folder_style.js';
import { SUITE_COLOR_TARGETS,
    format_rgba, is_dark_rgba, parse_rgba, sync_color_across_suite, text_color_for_css } from '../shell/ui/settings/color.js';
import { AUTO_GROUP_MODES, ExtensionSettings, FOLDER_POSITIONS } from '../core/ui/settings/gsettings.js';
import { BORDER_PRESETS } from '../shell/ui/settings/prefs_pages.js';
import { build_about_page } from '../shell/ui/settings/about_page.js';
import { build_folder_styling_page } from '../shell/ui/settings/folder_page.js';
const DECODER = new TextDecoder('utf-8');
const REPO_ROOT = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
const CODE_ROOTS = ['core', 'shell'].map((name) => GLib.build_filenamev([REPO_ROOT, name]));
const is_code = (file) => CODE_ROOTS.some((root) => file.startsWith(root + '/'));
function assert(cond, msg) { if (!cond) throw new Error(`Verification failed: ${msg}`); }

function create_test_workspace() {
    const tmp_dir = GLib.dir_make_tmp('coral-verify-XXXXXX');
    const schema_xml = 'org.gnome.shell.extensions.coral.gschema.xml';
    const dst_xml = Gio.File.new_for_path(GLib.build_filenamev([tmp_dir, schema_xml]));
    Gio.File.new_for_path(GLib.build_filenamev([REPO_ROOT,
        'shell', 'schemas', schema_xml])).copy(dst_xml, Gio.FileCopyFlags.OVERWRITE, null, null);
    assert(Gio.Subprocess.new(['glib-compile-schemas', tmp_dir], Gio.SubprocessFlags.NONE).wait_check(null), 'schema');
    const src = Gio.SettingsSchemaSource.new_from_directory(tmp_dir, Gio.SettingsSchemaSource.get_default(), false);
    const mem_backend = Gio.memory_settings_backend_new();
    const ext_settings = new Gio.Settings({ settings_schema: src.lookup('org.gnome.shell.extensions.coral',
        true), backend: mem_backend });
    const settings = new ExtensionSettings(ext_settings);
    const suite_dir = GLib.build_filenamev([tmp_dir, 'coral@studio2201.github.io', 'schemas']);
    GLib.mkdir_with_parents(suite_dir, 0o755);
    const suite_comp = Gio.File.new_for_path(GLib.build_filenamev([suite_dir, 'gschemas.compiled']));
    Gio.File.new_for_path(GLib.build_filenamev([tmp_dir,
        'gschemas.compiled'])).copy(suite_comp, Gio.FileCopyFlags.OVERWRITE, null, null);
    assert(SUITE_COLOR_TARGETS.length === 5 &&
        sync_color_across_suite('#6ad7e1',
        tmp_dir, mem_backend) === 1 && settings.border_color_rgba() === 'rgba(106, 215, 225, 1)', 'suite sync');
    settings.reset_defaults();
    return { tmp_dir, ext_settings, settings, suite_dir, suite_comp, dst_xml };
}

function verify_settings_defaults(s) {
    assert(s.folder_order_position() === 'alphabetical' && s.sort_folder_contents() && s.auto_group_overflow(), 'defs');
    assert(s.auto_group_mode() === 'overflow-only' && s.max_items_per_page() === 24 && !s.reverse_order(), 'grid defs');
    assert(!s.show_favorite_apps() && s.reset_page_on_open() && s.show_folder_border(), 'border defs');
    assert(FOLDER_POSITIONS.length === 3 && AUTO_GROUP_MODES.length === 2 && BORDER_PRESETS.length === 4, 'enums');
    assert(MAX_GRID_APPS === 512 && MAX_FOLDERS === 64 && CATEGORY_BUCKETS.length === 9, 'constants');
}

function verify_settings_clamping(s) {
    s.set_folder_order_position('start'); assert(s.folder_order_position() === 'start', 'folder pos start');
    s.set_folder_order_position('invalid'); assert(s.folder_order_position() === 'alphabetical', 'folder pos fallback');
    s.set_max_items_per_page(99); assert(s.max_items_per_page() === 48, 'clamp max items per page');
    s.set_max_items_per_page(4); assert(s.max_items_per_page() === 12, 'clamp min items per page');
    s.set_border_width(20); s.set_border_radius(80); s.set_border_color_rgba('#2ec27e');
    assert(s.border_width() === 8 && s.border_radius() === 36 && s.border_color_rgba() === 'rgba(46, 194, 126, 1)', 'border');
    assert(is_dark_rgba(parse_rgba('#111111')) && text_color_for_css('#ffffff') === '#000000', 'luminance');
    assert(format_rgba(parse_rgba('#zzzzzz')) === 'rgba(255, 0, 0, 1)', 'invalid hex falls back to default red');
    assert(build_folder_dialog_css(true,
        2, 24, 'rgb(255,0,0)') === 'border: 2px solid rgba(255, 0, 0, 1); border-radius: 24px;', 'css');
    assert(build_folder_dialog_css(false, 2, 24, 'rgb(255,0,0)') === '', 'disabled border css');
    s.reset_defaults();
    assert(s.max_items_per_page() === 24 && format_rgba(parse_rgba(s.border_color_rgba())) === 'rgba(255, 0, 0, 1)', 'rst');
}

function verify_grid_comparators() {
    assert(alphabetical_compare('Alacritty',
        'Firefox', false) < 0 && alphabetical_compare('Alacritty', 'Firefox', true) > 0, 'cmp');
    const folder_item = { id: 'Games', name: 'Games' }, app_item = { id: 'alacritty.desktop', name: 'Alacritty' };
    assert(compare_grid_items(folder_item, app_item, 'start', new Set(['Games']), false) < 0, 'folder at start');
    assert(compare_grid_items(folder_item, app_item, 'end', ['Games'], false) > 0, 'folder at end');
    assert(compare_grid_items(folder_item, app_item, 'alphabetical', ['Games'], false) > 0, 'folder alphabetical');
    const sorted_ids = sort_desktop_ids_by_name(['z.desktop', 'a.desktop'], (id) => (id === 'a.desktop' ? 'Alpha' : 'Zeta'));
    assert(sorted_ids[0] === 'a.desktop' && sorted_ids[1] === 'z.desktop', 'sort_desktop_ids_by_name');
}

function verify_category_classification() {
    assert(parse_desktop_categories('GNOME;GTK;Game;').includes('Game'), 'parse categories');
    assert(classify_app_category('Network;WebBrowser;')?.key === 'internet', 'classify internet');
    assert(classify_app_category('AudioVideo;Video;')?.key === 'media', 'classify media');
}

function verify_overflow_planner() {
    const small_loose = Array.from({ length: 18 }, (_, i) => ({ id: `app-${i}.desktop`, categories: 'Utility;' }));
    const existing_g = [{ id: 'Games', name: 'Games', apps: ['g1.desktop'] }];
    const no_overflow = plan_overflow_grouping([...small_loose, small_loose[0]], existing_g, 24, 'overflow-only');
    assert(!no_overflow.triggered && no_overflow.initial_top_level === 19, 'dedup & no auto-group when <= capacity');
    const all_cat = plan_overflow_grouping(small_loose, [], 24, 'all-categories');
    assert(all_cat.triggered && all_cat.assignments[0].folder_id === 'coral-accessories', 'all-cat');

    const overflow_loose = [
        ...Array.from({ length: 5 }, (_, i) => ({ id: `net-${i}.desktop`, categories: 'Network;WebBrowser;' })),
        ...Array.from({ length: 4 }, (_, i) => ({ id: `med-${i}.desktop`, categories: 'AudioVideo;Video;' })),
        ...Array.from({ length: 3 }, (_, i) => ({ id: `dev-${i}.desktop`, categories: 'Development;IDE;' })),
        ...Array.from({ length: 16 }, (_, i) => ({ id: `misc-${i}.desktop`, categories: '' })),
    ];
    const existing_f = [...existing_g, { id: 'Office', name: 'Office', apps: ['calc.desktop'] }];
    const plan = plan_overflow_grouping(overflow_loose, existing_f, 24, 'overflow-only');
    assert(plan.triggered && plan.initial_top_level === 30 && plan.final_top_level <= 24, 'overflow page prevented');
}

function create_folder_mocks() {
    const mem = new Map();
    const state = { children_ids: ['coral-games'] };
    const mk_child = (id) => {
        if (!mem.has(id)) {
            const st = { name: '', translate: false, apps: [], 'excluded-apps': [], categories: [] };
            mem.set(id, {
                get_string: (k) => st[k] || '', get_strv: (k) => (st[k] || []).slice(), is_writable: () => true,
                set_string: (k, v) => { st[k] = v; }, set_boolean: (k, v) => { st[k] = v; },
                set_value: (k, v) => { st[k] = v.deepUnpack(); }, reset: (k) => { st[k] = k === 'apps' ? [] : ''; },
            });
        }
        return mem.get(id);
    };
    const mock_fs = {
        get_strv: () => state.children_ids.slice(),
        is_writable: () => true, set_strv: (_k, v) => { state.children_ids = v.slice(); },
    };
    const mock_sys = {
        lookup_app: (id) => (id.startsWith('g-') ? { get_name: () => id } : null),
        get_installed: () => Array.from({ length: 15 }, (_, i) => ({
            get_id: () => `g-${14 - i}.desktop`, get_name: () => `Game ${14 - i}`,
            get_app_info: () => ({ should_show: () => true, get_categories: () => 'Game;' }),
        })),
    };
    return { mk_child, mock_fs, mock_sys, state };
}

function verify_folder_synchronizer(mocks, settings) {
    const { mk_child, mock_fs, mock_sys, state } = mocks;
    assert(apply_auto_grouping_if_needed(
        mock_fs, mock_sys, new Set(), 12, 'overflow-only', mk_child, settings), 'auto_group');
    assert(mk_child('coral-games').get_string('name') === 'Games', 'empty existing folder name repaired');
    assert(sort_all_folders(mock_fs,
        mock_sys, false, mk_child) && mk_child('coral-games').get_strv('apps')[0] === 'g-0.desktop', 'sort_all');
    assert(dissolve_coral_folders(mock_fs, mk_child) === 1 && state.children_ids.length === 0, 'dissolve_coral_folders');
    mk_child('coral-games').set_value('excluded-apps', new GLib.Variant('as', ['g-0.desktop']));
    mk_child('uuid-games').set_value('apps', new GLib.Variant('as', ['stale.desktop', 'g-2.desktop']));
    mk_child('ghost-docs').set_value('apps', new GLib.Variant('as', ['uninstalled.desktop']));
    mk_child('YaST').set_value('categories', new GLib.Variant('as', ['X-SuSE-YaST']));
    state.children_ids = ['YaST', 'ghost-docs'];
    assert(!apply_auto_grouping_if_needed(mock_fs,
        mock_sys, new Set(), 16, 'overflow-only', mk_child, settings), 'inactive ghost no overflow');
    state.children_ids = ['coral-games', 'uuid-games', 'ghost-docs', 'YaST'];
    assert(apply_auto_grouping_if_needed(mock_fs, mock_sys,
        new Set(), 12, 'overflow-only', mk_child, settings), 'auto_group with excluded');
    assert(!mk_child('coral-games').get_strv('apps').includes('g-0.desktop'), 'excluded respected per folder');
    assert(sort_all_folders(mock_fs, mock_sys, false, mk_child), 'sort preserves user folders');
    assert(mk_child('uuid-games').get_strv('apps').includes('stale.desktop'), 'non-coral folder entries preserved');
    assert(state.children_ids.includes('ghost-docs') && state.children_ids.includes('YaST'), 'non-coral folders kept');
    mk_child('Utilities').set_string('name', 'Utilities');
    mk_child('Utilities').set_value('apps', new GLib.Variant('as', ['keep-me.desktop']));
    state.children_ids = ['Utilities'];
    const util_sys = {
        lookup_app: (id) => ({ get_name: () => id }),
        get_installed: () => Array.from({ length: 14 }, (_, i) => ({
            get_id: () => `u-${i}.desktop`, get_name: () => `Util ${i}`,
            get_app_info: () => ({ should_show: () => true, get_categories: () => 'Archiving;' }),
        })),
    };
    assert(apply_auto_grouping_if_needed(mock_fs, util_sys, new Set(), 12, 'overflow-only', mk_child, settings),
        'merge into Utilities');
    assert(Array.isArray(settings.managed_folder_merges().Utilities), 'managed_folder_merges recorded');
    assert(dissolve_coral_folders(mock_fs, mk_child, settings) >= 1, 'unpack restores merged apps');
    assert(mk_child('Utilities').get_strv('apps').join(',') === 'keep-me.desktop', 'original app kept on unpack');
    assert(Object.keys(settings.managed_folder_merges()).length === 0, 'merges map cleared');
}

async function verify_gtk_pages(ext_settings, s) {
    try {
        const Gtk = (await import('gi://Gtk?version=4.0')).default, Adw = (await import('gi://Adw?version=1')).default;
        if (Gtk.init_check()) {
            Adw.init();
            const signals = [], page_f = build_folder_styling_page(ext_settings, s, signals), page_a = build_about_page();
            assert(page_f.get_title() === 'Folder Styling' && page_a.get_title() === 'About & Support', 'GTK4 pages');
            let root_to_walk = [page_f, page_a];
            const gres = '/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource';
            if (Gio.File.new_for_path(gres).query_exists(null)) {
                Gio.resources_register(Gio.Resource.load(gres));
                const { default: CoralPreferences } = await import('../shell/prefs.js');
                const prefs = Object.create(CoralPreferences.prototype), win = new Adw.PreferencesWindow();
                prefs.getSettings = () => ext_settings;
                prefs.fillPreferencesWindow(win);
                root_to_walk = [win];
            }
            const walk_labels = (w) => {
                if (!w) return;
                if (w instanceof Gtk.Label) {
                    const txt = w.get_text() || '';
                    assert(!txt.includes('&amp;'), `Unescaped &amp; in rendered Gtk.Label text: ${txt}`);
                    if (w.get_visible()) assert(txt.trim().length > 0, 'Empty visible Gtk.Label');
                }
                for (let c = w.get_first_child?.(); c; c = c.get_next_sibling?.()) walk_labels(c);
            };
            for (const r of root_to_walk) walk_labels(r);
            for (const [obj, sig] of signals) obj.disconnect(sig);
        }
    } catch (e) { if (String(e).includes('Verification failed')) throw e; }
}

function cleanup_test_workspace(workspace) {
    const comp = Gio.File.new_for_path(GLib.build_filenamev([workspace.tmp_dir, 'gschemas.compiled']));
    const s_root = Gio.File.new_for_path(GLib.build_filenamev([workspace.tmp_dir, 'coral@studio2201.github.io']));
    for (const f of [workspace.suite_comp,
        Gio.File.new_for_path(workspace.suite_dir), s_root, workspace.dst_xml, comp,
        Gio.File.new_for_path(workspace.tmp_dir)]) f.delete(null);
}

async function verify_behavioral_and_gtk_suite() {
    const workspace = create_test_workspace();
    verify_settings_defaults(workspace.settings);
    verify_settings_clamping(workspace.settings);
    verify_grid_comparators();
    verify_category_classification();
    verify_overflow_planner();
    verify_folder_synchronizer(create_folder_mocks(), workspace.settings);
    await verify_gtk_pages(workspace.ext_settings, workspace.settings);
    cleanup_test_workspace(workspace);
}

await verify_behavioral_and_gtk_suite();
print('OK: the headless behavioural suite passed.');
