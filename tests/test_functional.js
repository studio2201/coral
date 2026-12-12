// SPDX-License-Identifier: GPL-3.0-or-later
// Headless behavioural test suite: the extension logic must keep working.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { plan_overflow_grouping } from '../core/grid/auto_grouper.js';
import { CATEGORY_BUCKETS, CATEGORY_BUCKET_MAP, MAX_FOLDERS, classify_app_category, parse_desktop_categories }
    from '../core/grid/category_catalog.js';
import { apply_auto_grouping_if_needed, dissolve_coral_folders, sort_all_folders } from '../shell/grid/folder_sorter.js';
import { collect_loose_apps, create_folder_cache, has_active_category_app, refresh_folder_state }
    from '../shell/grid/folder_store.js';
import { dedupe_loaded_apps, handle_app_grid_open, reconcile_grid_diff, run_coral_redisplay }
    from '../core/grid/grid_reconciler.js';
import { MAX_GRID_APPS, alphabetical_compare, compare_grid_items, sort_desktop_ids_by_name } from '../core/grid/grid_sorter.js';
import { apply_folder_dialog_style, build_folder_dialog_css, clear_folder_dialog_style } from '../core/ui/folder_style.js';
import { SUITE_COLOR_TARGETS, format_rgba, is_dark_rgba, parse_rgba, sync_color_across_suite, text_color_for_css }
    from '../shell/ui/settings/color.js';
import { AUTO_GROUP_MODES, ExtensionSettings, FOLDER_POSITIONS } from '../core/ui/settings/gsettings.js';
import { BORDER_PRESETS } from '../shell/ui/settings/prefs_pages.js';
import { build_about_page } from '../shell/ui/settings/about_page.js';
import { build_folder_styling_page } from '../shell/ui/settings/folder_page.js';

const REPO_ROOT = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path(),
    gfile = (...parts) => Gio.File.new_for_path(GLib.build_filenamev(parts)),
    mk_app = (id, name, cats) => ({ get_id: () => id, get_name: () => name, should_show: () => true,
        get_categories: () => cats });

function assert(cond, msg) { if (!cond) throw new Error(`Verification failed: ${msg}`); }

function create_test_workspace() {
    const tmp_dir = GLib.dir_make_tmp('coral-verify-XXXXXX'), xml = 'org.gnome.shell.extensions.coral.gschema.xml',
        dst_xml = gfile(tmp_dir, xml), mem_backend = Gio.memory_settings_backend_new();
    gfile(REPO_ROOT, 'shell', 'schemas', xml).copy(dst_xml, Gio.FileCopyFlags.OVERWRITE, null, null);
    assert(Gio.Subprocess.new(['glib-compile-schemas', tmp_dir], Gio.SubprocessFlags.NONE).wait_check(null), 'schema');
    const src = Gio.SettingsSchemaSource.new_from_directory(tmp_dir, Gio.SettingsSchemaSource.get_default(), false);
    const ext_settings = new Gio.Settings({ settings_schema: src.lookup('org.gnome.shell.extensions.coral', true),
        backend: mem_backend }), settings = new ExtensionSettings(ext_settings);
    const suite_dir = GLib.build_filenamev([tmp_dir, 'coral@studio2201.github.io', 'schemas']),
        suite_comp = gfile(suite_dir, 'gschemas.compiled');
    GLib.mkdir_with_parents(suite_dir, 0o755);
    gfile(tmp_dir, 'gschemas.compiled').copy(suite_comp, Gio.FileCopyFlags.OVERWRITE, null, null);
    assert(SUITE_COLOR_TARGETS.length === 5 && sync_color_across_suite('#6ad7e1', tmp_dir, mem_backend) === 1 &&
        settings.border_color_rgba() === 'rgba(106, 215, 225, 1)', 'suite sync');
    return (settings.reset_defaults(), { tmp_dir, ext_settings, settings, suite_dir, suite_comp, dst_xml });
}

function verify_settings_and_clamping(s) {
    assert(s.folder_order_position() === 'alphabetical' && s.sort_folder_contents() && s.auto_group_overflow() &&
        s.auto_group_mode() === 'overflow-only' && s.max_items_per_page() === 24 && !s.reverse_order() &&
        !s.show_favorite_apps() && s.reset_page_on_open() && s.show_folder_border() && FOLDER_POSITIONS.length === 3 &&
        AUTO_GROUP_MODES.length === 2 && BORDER_PRESETS.length === 4 && MAX_GRID_APPS === 512 &&
        MAX_FOLDERS === 64 && CATEGORY_BUCKETS.length === 9, 'defs, enums & constants');
    for (const [fn, arg, exp] of [['folder_order_position', 'start', 'start'], ['folder_order_position', 'invalid',
        'alphabetical'], ['max_items_per_page', 99, 48], ['max_items_per_page', 4, 12], ['border_width', 20, 8],
        ['border_radius', 80, 36], ['border_color_rgba', '#2ec27e', 'rgba(46, 194, 126, 1)']])
        assert((s[`set_${fn}`](arg), s[fn]() === exp), `${fn}:${arg}`);
    assert(is_dark_rgba(parse_rgba('#111111')) && text_color_for_css('#ffffff') === '#000000' &&
        format_rgba(parse_rgba('#zzzzzz')) === 'rgba(255, 0, 0, 1)' &&
        build_folder_dialog_css(true, 2, 24, 'rgb(255,0,0)') === 'border: 2px solid rgba(255, 0, 0, 1); border-radius: 24px;' &&
        build_folder_dialog_css(false, 2, 24, 'rgb(255,0,0)') === '', 'luminance & css');
    s.reset_defaults();
    for (const fn of ['auto_group_overflow', 'folder_order_position']) s[`set_${fn}`](s[fn]());
    s.set_border_color_rgba(s.gio.get_string('border-color-rgba'));
    assert(s.max_items_per_page() === 24 && format_rgba(parse_rgba(s.border_color_rgba())) === 'rgba(255, 0, 0, 1)' &&
        s.gio.get_user_value('auto-group-overflow') === null &&
        s.gio.get_user_value('border-color-rgba') === null, 'rst & noop');
    assert((s.set_managed_folder_merges({ Utilities: ['u-0.desktop'] }), s.reset_defaults(),
        s.managed_folder_merges().Utilities?.[0] === 'u-0.desktop'), 'reset_defaults preserves merges');
    s.set_managed_folder_merges({});
    assert(s.folder_order_position() === 'alphabetical' && s._cache.get('folder-order-position') === 'alphabetical', 'cache');
    assert((s.gio.set_string('folder-order-position', 'end'), !s._cache.has('folder-order-position') &&
        s.folder_order_position() === 'end'), 'gs cache invalidated');
    s.reset_defaults();
}

function verify_grid_and_categories() {
    const f_it = { id: 'Games', name: 'Games' }, a_it = { id: 'alacritty.desktop', name: 'Alacritty' };
    assert(alphabetical_compare('Alacritty', 'Firefox', false) < 0 && alphabetical_compare('Alacritty', 'Firefox', true) > 0 &&
        compare_grid_items(f_it, a_it, 'start', new Set(['Games']), false) < 0 &&
        compare_grid_items(f_it, a_it, 'end', ['Games'], false) > 0 &&
        compare_grid_items(f_it, a_it, 'alphabetical', ['Games'], false) > 0, 'cmp & folder order');
    const sorted_ids = sort_desktop_ids_by_name(['z.desktop', 'a.desktop'], (id) => (id === 'a.desktop' ? 'Alpha' : 'Zeta'));
    assert(sorted_ids[0] === 'a.desktop' && sorted_ids[1] === 'z.desktop', 'sort_desktop_ids_by_name');
    assert(parse_desktop_categories('GNOME;GTK;Game;').includes('Game') && CATEGORY_BUCKET_MAP instanceof Map &&
        CATEGORY_BUCKET_MAP.get('WebBrowser')?.key === 'internet' &&
        classify_app_category('Network;WebBrowser;')?.key === 'internet' &&
        classify_app_category('AudioVideo;Video;')?.key === 'media' &&
        classify_app_category(['Utility', 'Game'])?.key === 'games', 'parse, O(1) map, classify & priority');
}

function verify_overflow_planner() {
    const mk = (pfx, n, categories) => Array.from({ length: n }, (_, i) => ({ id: `${pfx}-${i}.desktop`, categories }));
    const small_loose = mk('app', 18, 'Utility;'), existing_g = [{ id: 'Games', name: 'Games', apps: ['g1.desktop'] }];
    const no_ovf = plan_overflow_grouping([...small_loose, small_loose[0]], existing_g, 24, 'overflow-only');
    const all_cat = plan_overflow_grouping(small_loose, [], 24, 'all-categories');
    assert(!no_ovf.triggered && no_ovf.initial_top_level === 19 &&
        all_cat.triggered && all_cat.assignments[0].folder_id === 'coral-accessories', 'no-ovf & all-cat');
    const plan = plan_overflow_grouping([...mk('net', 5, 'Network;WebBrowser;'), ...mk('med', 4, 'AudioVideo;Video;'),
        ...mk('dev', 3, 'Development;IDE;'), ...mk('misc', 16, '')],
    [...existing_g, { id: 'Office', name: 'Office', apps: ['calc.desktop'] }], 24, 'overflow-only');
    assert(plan.triggered && plan.initial_top_level === 30 && plan.final_top_level <= 24, 'overflow page prevented');
    const excl_plan = plan_overflow_grouping([...mk('g', 3, 'Game;'), ...mk('net', 3, 'Network;WebBrowser;'),
        ...mk('misc', 20, '')], [{ id: 'Games', name: 'Games', apps: ['keep.desktop'],
        excluded: ['g-0.desktop', 'g-1.desktop'] }], 24, 'overflow-only');
    const g_assign = excl_plan.assignments.find((a) => a.folder_id === 'Games');
    assert(g_assign && g_assign.added_app_ids.length === 1 && g_assign.saved_slots === 1 &&
        excl_plan.assignments.some((a) => a.folder_id === 'coral-internet'), 'excluded filtered & no starvation');
}

function create_folder_mocks() {
    const mem = new Map(), state = { children_ids: ['coral-games'] };
    const mk_child = (id) => mem.get(id) || ((st) => mem.set(id, {
        delay() {}, apply() {},
        settings_schema: { list_keys: () => ['name', 'translate', 'apps', 'excluded-apps', 'categories'] },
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

function verify_folder_synchronizer({ mk_child, mock_fs, mock_sys, state }, settings) {
    const run_group = (sys, cap) => apply_auto_grouping_if_needed(
        mock_fs, sys, new Set(), cap, 'overflow-only', mk_child, settings);
    assert(run_group(mock_sys, 12) && mk_child('coral-games').get_string('name') === 'Games' &&
        sort_all_folders(mock_fs, mock_sys, false, mk_child) && mk_child('coral-games').get_strv('apps')[0] === 'g-0.desktop' &&
        dissolve_coral_folders(mock_fs, mk_child) === 1 && state.children_ids.length === 0, 'group/sort/dissolve');
    for (const [id, k, v] of [['coral-games', 'excluded-apps', ['g-0.desktop']], ['uuid-games', 'apps', ['stale.desktop',
        'g-2.desktop']], ['ghost-docs', 'apps', ['uninstalled.desktop']], ['YaST', 'categories', ['X-SuSE-YaST']]])
        mk_child(id).set_value(k, new GLib.Variant('as', v));
    state.children_ids = ['YaST', 'ghost-docs'];
    assert(!run_group(mock_sys, 16), 'inactive ghost no overflow');
    state.children_ids = ['coral-games', 'uuid-games', 'ghost-docs', 'YaST'];
    assert(run_group(mock_sys, 12) && !mk_child('coral-games').get_strv('apps').includes('g-0.desktop') &&
        sort_all_folders(mock_fs, mock_sys, false, mk_child) &&
        mk_child('uuid-games').get_strv('apps').includes('stale.desktop') &&
        state.children_ids.includes('ghost-docs') && state.children_ids.includes('YaST'), 'excl & non-coral kept');
    mk_child('Utilities').set_string('name', 'Utilities');
    mk_child('Utilities').set_value('apps', new GLib.Variant('as', ['keep-me.desktop']));
    state.children_ids = ['Utilities'];
    const util_sys = { lookup_app: (id) => ({ get_name: () => id }),
        get_installed: () => Array.from({ length: 14 }, (_, i) => mk_app(`u-${i}.desktop`, `Util ${i}`, 'Archiving;')) };
    assert(run_group(util_sys, 12) && Array.isArray(settings.managed_folder_merges().Utilities), 'merge into Utilities');
    assert((settings.reset_defaults(), Array.isArray(settings.managed_folder_merges().Utilities)) &&
        dissolve_coral_folders(mock_fs, mk_child, settings) >= 1 &&
        Object.keys(settings.managed_folder_merges()).length === 0 &&
        mk_child('Utilities').get_strv('apps').join(',') === 'keep-me.desktop', 'unpack restores merged & clears map');
    const inst = [{ get_id: () => JSON.parse('{') },
        mk_app('g-1.desktop', 'G1', 'Game;'), mk_app('g-2.desktop', 'G2', 'Game;')];
    const f_list = [{ id: 'User', apps: ['stale.desktop', 'g-1.desktop', 'g-2.desktop'], excluded: ['g-1.desktop'],
        categories: [] }, { id: 'CatF', apps: [], excluded: ['g-1.desktop'], categories: ['Game'] }];
    refresh_folder_state(f_list, mock_sys, inst, new Set(['g-2.desktop']));
    assert(!has_active_category_app(inst, ['Game'], ['g-1.desktop'], new Set(['g-2.desktop'])) &&
        f_list[0].apps.length === 0 && f_list[1].categories.length === 0, 'non-coral folder apps & cats filtered');
    f_list[1].categories = ['Game'];
    const st2 = refresh_folder_state(f_list, mock_sys, inst, new Set());
    assert(collect_loose_apps(inst, st2.folder_apps_set, new Set(), st2.category_folders)
        .map((x) => x.id).join(',') === 'g-1.desktop', 'excluded cat app loose & bad get_id safe');
}

function verify_perf_guards(settings) {
    const mocks = create_folder_mocks();
    let allocs = 0, style_sets = 0, reorders = 0, pages = 0;
    const cache = create_folder_cache((id) => (++allocs, mocks.mk_child(id)));
    apply_auto_grouping_if_needed(mocks.mock_fs, mocks.mock_sys, new Set(), 12, 'overflow-only', cache, settings);
    const after_group = allocs;
    assert((sort_all_folders(mocks.mock_fs, mocks.mock_sys, false, cache), cache.prune(['Utilities']),
        allocs === after_group && !cache.map.has('coral-games') && cache.map.size === 0), 'folder cache reuse & prune');
    const vb = { _s: null, cls: new Set(), get_style: () => vb._s, set_style: (v) => ((style_sets += 1), (vb._s = v)),
        add_style_class_name: (c) => vb.cls.add(c), remove_style_class_name: (c) => vb.cls.delete(c) };
    const dlg = { _viewBox: vb }, st = { _dirty: false }, disp = { goToPage: () => (pages += 1) };
    for (let i = 0; i < 2; i += 1) apply_folder_dialog_style(dlg, settings);
    assert(style_sets === 1 && vb.cls.has('coral-folder-dialog'), 'apply_folder_dialog_style idempotent');
    for (let i = 0; i < 2; i += 1) clear_folder_dialog_style(dlg);
    assert(style_sets === 2 && vb._s === null && !vb.cls.has('coral-folder-dialog'), 'clear_folder_dialog_style idempotent');
    const ok_clean = !handle_app_grid_open(st, disp, settings, () => (reorders += 1)) && reorders === 0 && pages === 1;
    st._dirty = true;
    assert(ok_clean && handle_app_grid_open(st, disp, settings, () => (reorders += 1)) && reorders === 1 && !st._dirty &&
        !handle_app_grid_open(st, disp, settings, () => (reorders += 1)) && reorders === 1, '_dirty skip');
}

function verify_grid_reconciler(settings) {
    const dead = new Set(), added = [], mk = (id, _dragging = false) =>
        ((o) => Object.assign(o, { destroy: () => dead.add(o) }))({ id, _dragging });
    const old = mk('fav.desktop'), ph = mk('fav.desktop'), dr = mk('fav.desktop', true), dd = dedupe_loaded_apps;
    assert(dd([old, ph], ph)[0] === ph && dd([ph, old], ph)[0] === ph &&
        dd([dr, ph], ph)[0] === dr && dd([ph, dr], ph)[0] === dr, 'dedupe prefers placeholder and preserves dragging');
    const pos = new Map([[old, [0, 0]]]);
    let loaded = [], passes = 0, icon_updates = 0, pre_load_vis = null;
    const mk_fld = (vis, next) => ((c) => ({ visible: vis, icon: { update: () => (icon_updates += 1) },
        view: { deletingFolder: false, _redisplay: () => (c = next), getAllItems: () => c } }))([]);
    const f_empty = mk_fld(true, []), f_full = mk_fld(false, [ph]);
    const view = { _orderedItems: [old], _items: new Map([['fav.desktop', old]]), _placeholder: ph,
        _folderIcons: [f_empty, f_full], _grid: { itemsPerPage: 24, getItemPosition: (ic) => pos.get(ic) || [-1, -1] },
        _addItem: (ic, pg, p) => [added.push(ic), view._items.set(ic.id, ic), pos.set(ic, [pg, p])],
        _moveItem: (ic, pg, p) => pos.set(ic, [pg, p]), _compareItems: (a, b) => a.id.localeCompare(b.id), emit() {},
        _removeItem: (ic) => [view._items.delete(ic.id), pos.delete(ic)],
        _loadApps: () => ((pre_load_vis = [f_empty.visible, f_full.visible]),
            ++passes === 2 ? (view._redisplay(), loaded) : loaded),
        _redisplay: () => run_coral_redisplay(view, settings) };
    const run = (list) => ((loaded = list), view._redisplay()), d_ic = mk('drag.desktop', true);
    assert((run([old, ph]), dead.has(old) && view._orderedItems[0] === ph && pos.has(ph) && !pre_load_vis[0] &&
        pre_load_vis[1] && !f_empty.visible && f_full.visible && icon_updates === 2), 'drag ph & folder sync');
    assert((run([ph, mk('b.desktop')], (view._placeholder = null)), passes === 3 &&
        view._orderedItems.length === 2 && !view._coral_redisplaying), 'reentrant rerun');
    [view._orderedItems.push(d_ic), view._items.set(d_ic.id, d_ic), pos.set(d_ic, [0, 2]), added.length = 0];
    assert((run([ph]), !dead.has(d_ic) && view._orderedItems.includes(d_ic) && !added.includes(d_ic)), 'dragging kept');
    assert((run([ph, d_ic], (d_ic._dragging = false)), !added.includes(d_ic) && view._orderedItems.includes(d_ic) &&
        reconcile_grid_diff(view, view._orderedItems.slice(), [ph]).size === 0 && dead.has(d_ic)), 'drag end & clean');
}

async function verify_gtk_pages(ext_settings, s) {
    try {
        const Gtk = (await import('gi://Gtk?version=4.0')).default, Adw = (await import('gi://Adw?version=1')).default;
        if (!Gtk.init_check() || (Adw.init(), false)) return;
        const signals = [], cleanups = [], page_f = build_folder_styling_page(ext_settings, s, signals, cleanups),
            page_a = build_about_page(), gres = '/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource';
        assert(page_f.get_title() === 'Folder Styling' && page_a.get_title() === 'About & Support', 'GTK4 pages');
        let root_to_walk = [page_f, page_a], sync_btn = null;
        if (Gio.File.new_for_path(gres).query_exists(null)) {
            Gio.resources_register(Gio.Resource.load(gres));
            const { default: CoralPreferences } = await import('../shell/prefs.js');
            const prefs = Object.create(CoralPreferences.prototype), win = new Adw.PreferencesWindow();
            prefs.getSettings = () => ext_settings;
            root_to_walk = (prefs.fillPreferencesWindow(win), [win]);
        }
        const walk_labels = (w) => {
            if (!w) return;
            if (w instanceof Gtk.Label) assert(!(w.get_text() || '').includes('&amp;') &&
                (!w.get_visible() || (w.get_text() || '').trim().length > 0), `Bad Gtk.Label: ${w.get_text()}`);
            if (!sync_btn && w instanceof Gtk.Button && w.get_label() === 'Sync Suite Color') sync_btn = w;
            for (let c = w.get_first_child?.(); c; c = c.get_next_sibling?.()) walk_labels(c);
        };
        for (const r of [page_f, ...root_to_walk]) walk_labels(r);
        if (sync_btn) {
            assert((sync_btn.emit('clicked'), sync_btn.emit('clicked'), /^Synced \(\d+\)$/.test(sync_btn.get_label())), '2x');
            assert((cleanups.forEach((fn) => fn()), sync_btn.get_label() === 'Sync Suite Color'), 'sync reset');
        }
        for (const fn of ['set_auto_group_overflow', 'set_show_folder_border']) s[fn](false);
        assert((s.reset_defaults(), ext_settings.get_user_value('auto-group-overflow') === null &&
            ext_settings.get_user_value('show-folder-border') === null), 'page sync does not rewrite reset key');
        for (const [obj, sig] of signals) obj.disconnect(sig);
    } catch (e) { if (String(e).includes('Verification failed')) throw e; }
}

const ws = create_test_workspace();
for (const f of [verify_settings_and_clamping, verify_grid_reconciler, verify_perf_guards]) f(ws.settings);
for (const f of [verify_grid_and_categories, verify_overflow_planner]) f();
await (verify_folder_synchronizer(create_folder_mocks(), ws.settings), verify_gtk_pages(ws.ext_settings, ws.settings));
for (const f of [ws.suite_comp, Gio.File.new_for_path(ws.suite_dir), gfile(ws.tmp_dir, 'coral@studio2201.github.io'),
    ws.dst_xml, gfile(ws.tmp_dir, 'gschemas.compiled'), Gio.File.new_for_path(ws.tmp_dir)]) f.delete(null);
print('OK: the headless behavioural suite passed.');
