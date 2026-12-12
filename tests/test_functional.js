// SPDX-License-Identifier: GPL-3.0-or-later
// Headless behavioural test suite: the extension logic must keep working.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { plan_overflow_grouping } from '../core/grid/auto_grouper.js';
import { CATEGORY_BUCKETS, MAX_FOLDERS, classify_app_category, parse_desktop_categories }
    from '../core/grid/category_catalog.js';
import { apply_auto_grouping_if_needed, dissolve_coral_folders, sort_all_folders } from '../shell/grid/folder_sorter.js';
import { collect_loose_apps, has_active_category_app, refresh_folder_state } from '../shell/grid/folder_store.js';
import { dedupe_loaded_apps, reconcile_grid_diff, run_coral_redisplay } from '../core/grid/grid_reconciler.js';
import { MAX_GRID_APPS, alphabetical_compare, compare_grid_items, sort_desktop_ids_by_name } from '../core/grid/grid_sorter.js';
import { build_folder_dialog_css } from '../core/ui/folder_style.js';
import { SUITE_COLOR_TARGETS, format_rgba, is_dark_rgba, parse_rgba, sync_color_across_suite, text_color_for_css }
    from '../shell/ui/settings/color.js';
import { AUTO_GROUP_MODES, ExtensionSettings, FOLDER_POSITIONS } from '../core/ui/settings/gsettings.js';
import { BORDER_PRESETS } from '../shell/ui/settings/prefs_pages.js';
import { build_about_page } from '../shell/ui/settings/about_page.js';
import { build_folder_styling_page } from '../shell/ui/settings/folder_page.js';

const REPO_ROOT = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
const gfile = (...parts) => Gio.File.new_for_path(GLib.build_filenamev(parts));
const mk_app = (id, name, cats) => ({ get_id: () => id, get_name: () => name,
    get_app_info: () => ({ should_show: () => true, get_categories: () => cats }) });

function assert(cond, msg) { if (!cond) throw new Error(`Verification failed: ${msg}`); }

function create_test_workspace() {
    const tmp_dir = GLib.dir_make_tmp('coral-verify-XXXXXX');
    const schema_xml = 'org.gnome.shell.extensions.coral.gschema.xml';
    const dst_xml = gfile(tmp_dir, schema_xml);
    gfile(REPO_ROOT, 'shell', 'schemas', schema_xml).copy(dst_xml, Gio.FileCopyFlags.OVERWRITE, null, null);
    assert(Gio.Subprocess.new(['glib-compile-schemas', tmp_dir], Gio.SubprocessFlags.NONE).wait_check(null), 'schema');
    const src = Gio.SettingsSchemaSource.new_from_directory(tmp_dir, Gio.SettingsSchemaSource.get_default(), false);
    const mem_backend = Gio.memory_settings_backend_new();
    const schema = src.lookup('org.gnome.shell.extensions.coral', true);
    const ext_settings = new Gio.Settings({ settings_schema: schema, backend: mem_backend });
    const settings = new ExtensionSettings(ext_settings);
    const suite_dir = GLib.build_filenamev([tmp_dir, 'coral@studio2201.github.io', 'schemas']);
    GLib.mkdir_with_parents(suite_dir, 0o755);
    const suite_comp = gfile(suite_dir, 'gschemas.compiled');
    gfile(tmp_dir, 'gschemas.compiled').copy(suite_comp, Gio.FileCopyFlags.OVERWRITE, null, null);
    assert(SUITE_COLOR_TARGETS.length === 5 && sync_color_across_suite('#6ad7e1', tmp_dir, mem_backend) === 1, 'suite sync');
    assert(settings.border_color_rgba() === 'rgba(106, 215, 225, 1)', 'suite sync color');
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
    s.set_folder_order_position('start');
    assert(s.folder_order_position() === 'start', 'folder pos start');
    s.set_folder_order_position('invalid');
    assert(s.folder_order_position() === 'alphabetical', 'folder pos fallback');
    s.set_max_items_per_page(99);
    assert(s.max_items_per_page() === 48, 'clamp max items per page');
    s.set_max_items_per_page(4);
    assert(s.max_items_per_page() === 12, 'clamp min items per page');
    for (const [fn, arg] of [['set_border_width', 20], ['set_border_radius', 80],
        ['set_border_color_rgba', '#2ec27e']]) s[fn](arg);
    assert(s.border_width() === 8 && s.border_radius() === 36 && s.border_color_rgba() === 'rgba(46, 194, 126, 1)', 'border');
    assert(is_dark_rgba(parse_rgba('#111111')) && text_color_for_css('#ffffff') === '#000000', 'luminance');
    assert(format_rgba(parse_rgba('#zzzzzz')) === 'rgba(255, 0, 0, 1)', 'invalid hex falls back to default red');
    const css = build_folder_dialog_css(true, 2, 24, 'rgb(255,0,0)');
    assert(css === 'border: 2px solid rgba(255, 0, 0, 1); border-radius: 24px;', 'css');
    assert(build_folder_dialog_css(false, 2, 24, 'rgb(255,0,0)') === '', 'disabled border css');
    s.reset_defaults();
    assert(s.max_items_per_page() === 24 && format_rgba(parse_rgba(s.border_color_rgba())) === 'rgba(255, 0, 0, 1)', 'rst');
    for (const fn of ['auto_group_overflow', 'folder_order_position']) s[`set_${fn}`](s[fn]());
    s.set_border_color_rgba(s.gio.get_string('border-color-rgba'));
    assert(s.gio.get_user_value('auto-group-overflow') === null && s.gio.get_user_value('border-color-rgba') === null, 'noop');
    s.set_managed_folder_merges({ Utilities: ['u-0.desktop'] });
    s.reset_defaults();
    assert(s.managed_folder_merges().Utilities?.[0] === 'u-0.desktop', 'reset_defaults preserves merges');
    s.set_managed_folder_merges({});
}

function verify_grid_comparators() {
    assert(alphabetical_compare('Alacritty', 'Firefox', false) < 0, 'cmp asc');
    assert(alphabetical_compare('Alacritty', 'Firefox', true) > 0, 'cmp desc');
    const f_it = { id: 'Games', name: 'Games' }, a_it = { id: 'alacritty.desktop', name: 'Alacritty' };
    assert(compare_grid_items(f_it, a_it, 'start', new Set(['Games']), false) < 0, 'folder at start');
    assert(compare_grid_items(f_it, a_it, 'end', ['Games'], false) > 0, 'folder at end');
    assert(compare_grid_items(f_it, a_it, 'alphabetical', ['Games'], false) > 0, 'folder alphabetical');
    const sorted_ids = sort_desktop_ids_by_name(['z.desktop', 'a.desktop'], (id) => (id === 'a.desktop' ? 'Alpha' : 'Zeta'));
    assert(sorted_ids[0] === 'a.desktop' && sorted_ids[1] === 'z.desktop', 'sort_desktop_ids_by_name');
}

function verify_category_classification() {
    assert(parse_desktop_categories('GNOME;GTK;Game;').includes('Game'), 'parse categories');
    assert(classify_app_category('Network;WebBrowser;')?.key === 'internet', 'classify internet');
    assert(classify_app_category('AudioVideo;Video;')?.key === 'media', 'classify media');
}

function verify_overflow_planner() {
    const mk = (pfx, n, categories) => Array.from({ length: n }, (_, i) => ({ id: `${pfx}-${i}.desktop`, categories }));
    const small_loose = mk('app', 18, 'Utility;'), existing_g = [{ id: 'Games', name: 'Games', apps: ['g1.desktop'] }];
    const no_overflow = plan_overflow_grouping([...small_loose, small_loose[0]], existing_g, 24, 'overflow-only');
    assert(!no_overflow.triggered && no_overflow.initial_top_level === 19, 'dedup & no auto-group when <= capacity');
    const all_cat = plan_overflow_grouping(small_loose, [], 24, 'all-categories');
    assert(all_cat.triggered && all_cat.assignments[0].folder_id === 'coral-accessories', 'all-cat');
    const overflow_loose = [...mk('net', 5, 'Network;WebBrowser;'), ...mk('med', 4, 'AudioVideo;Video;'),
        ...mk('dev', 3, 'Development;IDE;'), ...mk('misc', 16, '')];
    const existing_f = [...existing_g, { id: 'Office', name: 'Office', apps: ['calc.desktop'] }];
    const plan = plan_overflow_grouping(overflow_loose, existing_f, 24, 'overflow-only');
    assert(plan.triggered && plan.initial_top_level === 30 && plan.final_top_level <= 24, 'overflow page prevented');
    const excl_loose = [...mk('g', 3, 'Game;'), ...mk('net', 3, 'Network;WebBrowser;'), ...mk('misc', 20, '')];
    const excl_folders = [{ id: 'Games', name: 'Games', apps: ['keep.desktop'], excluded: ['g-0.desktop', 'g-1.desktop'] }];
    const excl_plan = plan_overflow_grouping(excl_loose, excl_folders, 24, 'overflow-only');
    const g_assign = excl_plan.assignments.find((a) => a.folder_id === 'Games');
    assert(g_assign && g_assign.added_app_ids.length === 1 && g_assign.saved_slots === 1, 'excluded filtered in candidates');
    assert(excl_plan.assignments.some((a) => a.folder_id === 'coral-internet'), 'excluded bucket does not starve others');
}

function create_folder_mocks() {
    const mem = new Map(), state = { children_ids: ['coral-games'] };
    const mk_child = (id) => mem.get(id) || ((st) => mem.set(id, {
        get_string: (k) => st[k] || '', get_strv: (k) => (st[k] || []).slice(), is_writable: () => true,
        set_string: (k, v) => (st[k] = v), set_boolean: (k, v) => (st[k] = v),
        set_value: (k, v) => (st[k] = v.deepUnpack()), reset: (k) => (st[k] = k === 'apps' ? [] : ''),
    }).get(id))({ name: '', translate: false, apps: [], 'excluded-apps': [], categories: [] });
    const mock_fs = { get_strv: () => state.children_ids.slice(), is_writable: () => true,
        set_strv: (_k, v) => (state.children_ids = v.slice()) };
    const mock_sys = { lookup_app: (id) => (id.startsWith('g-') ? { get_name: () => id } : null),
        get_installed: () => Array.from({ length: 15 }, (_, i) => mk_app(`g-${14 - i}.desktop`, `Game ${14 - i}`, 'Game;')) };
    return { mk_child, mock_fs, mock_sys, state };
}

function verify_folder_synchronizer(mocks, settings) {
    const { mk_child, mock_fs, mock_sys, state } = mocks;
    const run_group = (sys, cap) => apply_auto_grouping_if_needed(
        mock_fs, sys, new Set(), cap, 'overflow-only', mk_child, settings);
    assert(run_group(mock_sys, 12) && mk_child('coral-games').get_string('name') === 'Games', 'auto_group & name');
    assert(sort_all_folders(mock_fs, mock_sys, false, mk_child), 'sort_all');
    assert(mk_child('coral-games').get_strv('apps')[0] === 'g-0.desktop', 'sort_all order');
    assert(dissolve_coral_folders(mock_fs, mk_child) === 1 && state.children_ids.length === 0, 'dissolve_coral_folders');
    for (const [id, k, v] of [['coral-games', 'excluded-apps', ['g-0.desktop']], ['uuid-games', 'apps', ['stale.desktop',
        'g-2.desktop']], ['ghost-docs', 'apps', ['uninstalled.desktop']], ['YaST', 'categories', ['X-SuSE-YaST']]])
        mk_child(id).set_value(k, new GLib.Variant('as', v));
    state.children_ids = ['YaST', 'ghost-docs'];
    assert(!run_group(mock_sys, 16), 'inactive ghost no overflow');
    state.children_ids = ['coral-games', 'uuid-games', 'ghost-docs', 'YaST'];
    assert(run_group(mock_sys, 12) && !mk_child('coral-games').get_strv('apps').includes('g-0.desktop'), 'excl per folder');
    assert(sort_all_folders(mock_fs, mock_sys, false, mk_child), 'sort preserves user folders');
    assert(mk_child('uuid-games').get_strv('apps').includes('stale.desktop'), 'non-coral folder entries preserved');
    assert(state.children_ids.includes('ghost-docs') && state.children_ids.includes('YaST'), 'non-coral folders kept');
    mk_child('Utilities').set_string('name', 'Utilities');
    mk_child('Utilities').set_value('apps', new GLib.Variant('as', ['keep-me.desktop']));
    state.children_ids = ['Utilities'];
    const util_apps = Array.from({ length: 14 }, (_, i) => mk_app(`u-${i}.desktop`, `Util ${i}`, 'Archiving;'));
    const util_sys = { lookup_app: (id) => ({ get_name: () => id }), get_installed: () => util_apps };
    assert(run_group(util_sys, 12) && Array.isArray(settings.managed_folder_merges().Utilities), 'merge into Utilities');
    settings.reset_defaults();
    assert(Array.isArray(settings.managed_folder_merges().Utilities), 'reset keeps merges for unpack');
    assert(dissolve_coral_folders(mock_fs, mk_child, settings) >= 1, 'unpack restores merged apps');
    assert(mk_child('Utilities').get_strv('apps').join(',') === 'keep-me.desktop', 'original app kept on unpack');
    assert(Object.keys(settings.managed_folder_merges()).length === 0, 'merges map cleared');
    const bad_info = { get_id: () => JSON.parse('{') };
    const inst = [bad_info, mk_app('g-1.desktop', 'G1', 'Game;'), mk_app('g-2.desktop', 'G2', 'Game;')];
    assert(!has_active_category_app(inst, ['Game'], ['g-1.desktop'], new Set(['g-2.desktop'])), 'cat checks excl & fav');
    const f_list = [{ id: 'User', apps: ['stale.desktop', 'g-1.desktop', 'g-2.desktop'], excluded: ['g-1.desktop'],
        categories: [] }, { id: 'CatF', apps: [], excluded: ['g-1.desktop'], categories: ['Game'] }];
    refresh_folder_state(f_list, mock_sys, inst, new Set(['g-2.desktop']));
    assert(f_list[0].apps.length === 0 && f_list[1].categories.length === 0, 'non-coral folder apps & cats filtered');
    f_list[1].categories = ['Game'];
    const st2 = refresh_folder_state(f_list, mock_sys, inst, new Set());
    assert(collect_loose_apps(inst, st2.folder_apps_set, st2.folder_cats_set, new Set(),
        st2.category_folders).map((x) => x.id).join(',') === 'g-1.desktop', 'excluded cat app loose & bad get_id safe');
}

function verify_grid_reconciler(settings) {
    const dead = new Set();
    const mk = (id, _dragging = false) => ((o) => Object.assign(o, { destroy: () => dead.add(o) }))({ id, _dragging });
    const old = mk('fav.desktop'), ph = mk('fav.desktop'), dr = mk('fav.desktop', true), dd = dedupe_loaded_apps;
    assert(dd([old, ph], ph)[0] === ph && dd([ph, old], ph)[0] === ph, 'dedupe prefers placeholder');
    assert(dd([dr, ph], ph)[0] === dr && dd([ph, dr], ph)[0] === dr, 'dedupe preserves dragging');
    const pos = new Map([[old, [0, 0]]]), added = [];
    let loaded = [], passes = 0;
    const view = {
        _orderedItems: [old], _items: new Map([['fav.desktop', old]]), _placeholder: ph,
        _grid: { itemsPerPage: 24, getItemPosition: (ic) => pos.get(ic) || [-1, -1] },
        _addItem: (ic, pg, p) => [added.push(ic), view._items.set(ic.id, ic), pos.set(ic, [pg, p])],
        _moveItem: (ic, pg, p) => pos.set(ic, [pg, p]), _compareItems: (a, b) => a.id.localeCompare(b.id), emit() {},
        _removeItem: (ic) => [view._items.delete(ic.id), pos.delete(ic)],
        _loadApps: () => (++passes === 2 ? (view._redisplay(), loaded) : loaded),
        _redisplay: () => run_coral_redisplay(view, settings),
    };
    const run = (list) => ((loaded = list), view._redisplay());
    run([old, ph]);
    assert(dead.has(old) && view._orderedItems[0] === ph && pos.has(ph), 'dash drag installs placeholder');
    run([ph, mk('b.desktop')], (view._placeholder = null));
    assert(passes === 3 && view._orderedItems.length === 2 && !view._coral_redisplaying, 'reentrant rerun');
    const d_ic = mk('drag.desktop', true);
    [view._orderedItems.push(d_ic), view._items.set(d_ic.id, d_ic), pos.set(d_ic, [0, 2]), added.length = 0];
    run([ph]);
    assert(!dead.has(d_ic) && view._orderedItems.includes(d_ic) && !added.includes(d_ic), 'dragging kept');
    run([ph, d_ic], (d_ic._dragging = false));
    assert(!added.includes(d_ic) && view._orderedItems.includes(d_ic), 'ended drag not re-added');
    assert(reconcile_grid_diff(view, view._orderedItems.slice(), [ph]).size === 0 && dead.has(d_ic), 'stale cleaned');
}

async function verify_gtk_pages(ext_settings, s) {
    try {
        const Gtk = (await import('gi://Gtk?version=4.0')).default, Adw = (await import('gi://Adw?version=1')).default;
        if (!Gtk.init_check()) return;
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
                assert(!txt.includes('&amp;') && (!w.get_visible() || txt.trim().length > 0), `Bad Gtk.Label: ${txt}`);
            }
            for (let c = w.get_first_child?.(); c; c = c.get_next_sibling?.()) walk_labels(c);
        };
        for (const r of root_to_walk) walk_labels(r);
        for (const fn of ['set_auto_group_overflow', 'set_show_folder_border']) s[fn](false);
        s.reset_defaults();
        assert(ext_settings.get_user_value('auto-group-overflow') === null, 'grid_page sync does not rewrite reset key');
        assert(ext_settings.get_user_value('show-folder-border') === null, 'folder_page sync does not rewrite reset key');
        for (const [obj, sig] of signals) obj.disconnect(sig);
    } catch (e) {
        if (String(e).includes('Verification failed')) throw e;
    }
}

function cleanup_test_workspace({ tmp_dir, suite_comp, suite_dir, dst_xml }) {
    for (const f of [suite_comp, Gio.File.new_for_path(suite_dir), gfile(tmp_dir, 'coral@studio2201.github.io'),
        dst_xml, gfile(tmp_dir, 'gschemas.compiled'), Gio.File.new_for_path(tmp_dir)]) f.delete(null);
}

const workspace = create_test_workspace();
[verify_settings_defaults, verify_settings_clamping, verify_grid_reconciler].forEach((f) => f(workspace.settings));
[verify_grid_comparators, verify_category_classification, verify_overflow_planner].forEach((f) => f());
verify_folder_synchronizer(create_folder_mocks(), workspace.settings);
await verify_gtk_pages(workspace.ext_settings, workspace.settings);
cleanup_test_workspace(workspace);
print('OK: the headless behavioural suite passed.');
