// SPDX-License-Identifier: GPL-3.0-or-later
// Headless behavioural test suite: the extension logic must keep working.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as AG from '../core/grid/auto_grouper.js';
import * as CC from '../core/grid/category_catalog.js';
import { apply_auto_grouping_if_needed, dissolve_coral_folders, sort_all_folders } from '../shell/grid/folder_sorter.js';
import * as FS from '../shell/grid/folder_store.js';
import * as GR from '../core/grid/grid_reconciler.js';
import { MAX_GRID_APPS, alphabetical_compare, compare_grid_items, sort_desktop_ids_by_name } from '../core/grid/grid_sorter.js';
import { apply_folder_dialog_style, build_folder_dialog_css, clear_folder_dialog_style } from '../core/ui/folder_style.js';
import * as AU from '../core/ui/app_uninstall.js';
import * as Col from '../shell/ui/settings/color.js';
import { AUTO_GROUP_MODES, ExtensionSettings, FOLDER_POSITIONS, SORT_MODES } from '../core/ui/settings/gsettings.js';
import { sync_grid_density } from '../shell/grid/grid_density.js';
import { BORDER_PRESETS } from '../shell/ui/settings/prefs_pages.js';
import { build_about_page } from '../shell/ui/settings/about_page.js';
import { build_folder_styling_page } from '../shell/ui/settings/folder_page.js';
const REPO_ROOT = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path(), gfile = (...p) =>
    Gio.File.new_for_path(GLib.build_filenamev(p)), mk_app = (id, nm, cats) => ({ get_id: () => id, get_name: () => nm,
    should_show: () => true, get_categories: () => cats });
function assert(cond, msg) { if (!cond) throw new Error(`Verification failed: ${msg}`); }
function create_test_workspace() {
    const tmp_dir = GLib.dir_make_tmp('coral-verify-XXXXXX'), xml = 'org.gnome.shell.extensions.coral.gschema.xml',
        dst_xml = gfile(tmp_dir, xml), mem = Gio.memory_settings_backend_new(), suite_dir = GLib.build_filenamev([tmp_dir,
        'coral@studio2201.github.io', 'schemas']), suite_comp = gfile(suite_dir, 'gschemas.compiled');
    (gfile(REPO_ROOT, 'shell', 'schemas', xml).copy(dst_xml, Gio.FileCopyFlags.OVERWRITE, null, null), assert(
        Gio.Subprocess.new(['glib-compile-schemas', tmp_dir], Gio.SubprocessFlags.NONE).wait_check(null), 'schema'));
    const src = Gio.SettingsSchemaSource.new_from_directory(tmp_dir, Gio.SettingsSchemaSource.get_default(), false),
        ext_settings = new Gio.Settings({ settings_schema: src.lookup('org.gnome.shell.extensions.coral', true),
        backend: mem }), settings = new ExtensionSettings(ext_settings);
    (GLib.mkdir_with_parents(suite_dir, 0o755), gfile(tmp_dir, 'gschemas.compiled').copy(suite_comp,
        Gio.FileCopyFlags.OVERWRITE, null, null), assert(Col.SUITE_COLOR_TARGETS.length === 5 && Col.sync_color_across_suite(
        '#6ad7e1', tmp_dir, mem) === 1 && settings.border_color_rgba() === 'rgba(106, 215, 225, 1)' &&
        Col.sync_geometry_across_suite(5, 18, tmp_dir, mem) === 1 && settings.border_width() === 5 && settings.border_radius()
        === 18 && Col.sync_geometry_across_suite(99, 99, tmp_dir, mem) === 1 && settings.border_width() === 8 &&
        settings.border_radius() === 36, 'suite sync'), settings.reset_defaults());
    return { tmp_dir, ext_settings, settings, suite_dir, suite_comp, dst_xml };
}
function verify_settings_and_clamping(s) {
    assert(s.folder_order_position() === 'alphabetical' && s.sort_folder_contents() && s.auto_group_overflow() &&
        s.auto_group_mode() === 'overflow-only' && s.max_items_per_page() === 24 && !s.reverse_order() &&
        !s.show_favorite_apps() && s.reset_page_on_open() && s.show_folder_border() && s.grid_columns() === 0 &&
        s.grid_rows() === 0 && s.sort_mode() === 'alphabetical' && s.excluded_from_auto_group().length === 0 &&
        !s.tint_folder_icons() && s.show_uninstall_in_menu() && FOLDER_POSITIONS.length === 3 &&
        AUTO_GROUP_MODES.length === 2 && SORT_MODES.length === 3 && BORDER_PRESETS.length === 4 &&
        MAX_GRID_APPS === 512 && CC.MAX_FOLDERS === 64 && CC.CATEGORY_BUCKETS.length === 9, 'defs, enums & constants');
    for (const [fn, arg, exp] of [['folder_order_position', 'start', 'start'], ['folder_order_position', 'bad',
        'alphabetical'], ['max_items_per_page', 99, 48], ['max_items_per_page', 4, 12], ['border_width', 20, 8],
        ['border_radius', 80, 36], ['border_color_rgba', '#2ec27e', 'rgba(46, 194, 126, 1)'], ['grid_columns', 99, 12],
        ['grid_rows', 99, 8], ['grid_columns', 1, 2], ['grid_rows', 1, 2], ['grid_rows', 5, 5], ['sort_mode', 'most-used',
        'most-used'], ['sort_mode', 'bad', 'alphabetical'], ['tint_folder_icons', true, true], ['show_uninstall_in_menu',
        false, false]]) assert((s[`set_${fn}`](arg), s[fn]() === exp), fn);
    assert((s.gio.set_int('grid-columns', 1), s.grid_columns() === 2) && (s.set_excluded_from_auto_group(['a.desktop',
        'a.desktop', 'b.desktop', '']), s.excluded_from_auto_group().join(',') === 'a.desktop,b.desktop') &&
        Col.is_dark_rgba(Col.parse_rgba('#111111')) && Col.text_color_for_css('#ffffff') === '#000000' &&
        Col.format_rgba(Col.parse_rgba('#zzzzzz')) === 'rgba(255, 0, 0, 1)' && !build_folder_dialog_css(false, 2, 24,
        'rgb(255,0,0)') && build_folder_dialog_css(true, 2, 24, 'rgb(255,0,0)') ===
        'border: 2px solid rgba(255, 0, 0, 1); border-radius: 24px;', 'raw, dedupe, luminance & css');
    (s.set_show_uninstall_in_menu(false), s.reset_defaults());
    for (const fn of ['auto_group_overflow', 'folder_order_position']) s[`set_${fn}`](s[fn]());
    assert(s.show_uninstall_in_menu() && !s.gio.get_user_value('show-uninstall-in-menu') && (s.set_border_color_rgba(
        s.gio.get_string('border-color-rgba')), s.max_items_per_page() === 24 && Col.format_rgba(Col.parse_rgba(
        s.border_color_rgba())) === 'rgba(255, 0, 0, 1)' && s.gio.get_user_value('auto-group-overflow') === null &&
        s.gio.get_user_value('border-color-rgba') === null) && (s.set_managed_folder_merges({ Utilities: ['u-0.desktop'] }),
        s.reset_defaults(), s.managed_folder_merges().Utilities?.[0] === 'u-0.desktop') && (s.set_managed_folder_merges({}),
        s.folder_order_position() === 'alphabetical' && s._cache.get('folder-order-position') === 'alphabetical' &&
        (s.gio.set_string('folder-order-position', 'end'), !s._cache.has('folder-order-position') &&
        s.folder_order_position() === 'end')), 'noop, reset & cache invalidation');
    s.reset_defaults();
}
function verify_grid_and_categories() {
    const f_it = { id: 'Games', name: 'Games' }, a_it = { id: 'alacritty.desktop', name: 'Alacritty' },
        b_it = { id: 'b.desktop', name: 'Beta' }, c_it = { id: 'c.desktop', name: 'Gamma' }, cmp = compare_grid_items,
        sc = new Map([['alacritty.desktop', 1], ['b.desktop', 10]]), sorted_ids = sort_desktop_ids_by_name(['z.desktop',
        'a.desktop'], (id) => (id === 'a.desktop' ? 'Alpha' : 'Zeta')), used = { mode: 'most-used', usage_compare: (x, y) =>
        (sc.get(y) ?? 0) - (sc.get(x) ?? 0) }, rec = { mode: 'recently-installed', mtime_map: new Map([['alacritty.desktop',
        100], ['b.desktop', 300]]) };
    assert(alphabetical_compare('Alacritty', 'Firefox', false) < 0 && alphabetical_compare('Alacritty', 'Firefox', true) > 0 &&
        cmp(f_it, a_it, 'start', new Set(['Games']), false) < 0 && cmp(f_it, a_it, 'end', ['Games'], false) > 0 && cmp(f_it,
        a_it, 'alphabetical', ['Games'], false) > 0 && cmp(b_it, a_it, 'alphabetical', [], false, used) < 0 && cmp(b_it, a_it,
        'alphabetical', [], true, used) > 0 && cmp(f_it, b_it, 'start', new Set(['Games']), false, used) < 0 && cmp(a_it, c_it,
        'alphabetical', [], false, { mode: 'most-used', usage_compare: () => 0 }) < 0 && cmp(b_it, a_it, 'alphabetical', [],
        false, rec) < 0 && cmp(b_it, a_it, 'alphabetical', [], true, rec) > 0 && cmp(a_it, c_it, 'alphabetical', [], true, rec)
        > 0 && sorted_ids[0] === 'a.desktop' && sorted_ids[1] === 'z.desktop' && CC.parse_desktop_categories(
        'GNOME;GTK;Game;').includes('Game') && CC.CATEGORY_BUCKET_MAP instanceof Map && CC.CATEGORY_BUCKET_MAP.get(
        'WebBrowser')?.key === 'internet' && CC.classify_app_category('Network;WebBrowser;')?.key === 'internet' &&
        CC.classify_app_category('AudioVideo;Video;')?.key === 'media' && CC.classify_app_category(['Utility', 'Game'])?.key ===
        'games', 'sort modes & categories');
}
function verify_overflow_planner() {
    const mk = (pfx, n, categories) => Array.from({ length: n }, (_, i) => ({ id: `${pfx}-${i}.desktop`, categories })),
        pg = AG.plan_overflow_grouping, small = mk('app', 18, 'Utility;'), eg = [{ id: 'Games', name: 'Games',
        apps: ['g1.desktop'] }], no_ovf = pg([...small, small[0]], eg, 24, 'overflow-only'), all_cat = pg(small, [], 24,
        'all-categories'), plan = pg([...mk('net', 5, 'Network;WebBrowser;'), ...mk('med', 4, 'AudioVideo;Video;'), ...mk('dev',
        3, 'Development;IDE;'), ...mk('misc', 16, '')], [...eg, { id: 'Office', name: 'Office', apps: ['calc.desktop'] }], 24,
        'overflow-only'), excl = pg([...mk('g', 3, 'Game;'), ...mk('net', 3, 'Network;WebBrowser;'), ...mk('misc', 20, '')],
        [{ id: 'Games', name: 'Games', apps: ['keep.desktop'], excluded: ['g-0.desktop', 'g-1.desktop'] }], 24), ga =
        excl.assignments.find((a) => a.folder_id === 'Games'), ge = pg([...mk('g', 4, 'Game;'), ...mk('misc', 22, '')], [], 24,
        'overflow-only', ['g-0.desktop', 'g-1.desktop']);
    for (const [m, c, r, exp] of [[24, 0, 0, 24], [40, 0, 0, 40], [24, 5, 0, 20], [24, 0, 5, 30], [24, 7, 5, 35], [24, 12,
        8, 96], [24, 1, 0, 8], [24, 0, 1, 12], [24, 1, 1, 4]]) assert(AG.resolve_page_capacity(m, c, r) === exp, 'cap');
    assert(!no_ovf.triggered && no_ovf.initial_top_level === 19 && !pg(mk('g', 30, 'Game;'), [], 35).triggered && pg(mk('g',
        36, 'Game;'), [], 35).triggered && all_cat.triggered && all_cat.assignments[0].folder_id === 'coral-accessories' &&
        plan.triggered && plan.initial_top_level === 30 && plan.final_top_level <= 24 && ga && ga.added_app_ids.length === 1 &&
        ga.saved_slots === 1 && excl.assignments.some((a) => a.folder_id === 'coral-internet') && ge.triggered &&
        ge.initial_top_level === 26 && ge.assignments[0].added_app_ids.join(',') === 'g-2.desktop,g-3.desktop', 'overflow');
}
function create_folder_mocks() {
    const mem = new Map(), state = { children_ids: ['coral-games'] },
        mk_child = (id) => mem.get(id) || ((st) => mem.set(id, { delay() {}, apply() {},
            settings_schema: { list_keys: () => ['name', 'translate', 'apps', 'excluded-apps', 'categories'] },
            get_string: (k) => st[k] || '', get_strv: (k) => (st[k] || []).slice(), is_writable: () => true,
            set_string: (k, v) => (st[k] = v), set_boolean: (k, v) => (st[k] = v),
            set_value: (k, v) => (st[k] = v.deepUnpack()), reset: (k) => (st[k] = k === 'apps' ? [] : ''),
        }).get(id))({ name: '', translate: false, apps: [], 'excluded-apps': [], categories: [] });
    return { mk_child, mock_fs: { get_strv: () => state.children_ids.slice(), is_writable: () => true,
        set_strv: (_k, v) => (state.children_ids = v.slice()) }, mock_sys: { lookup_app: (id) => (id.startsWith('g-')
        ? { get_name: () => id } : null), get_installed: () => Array.from({ length: 15 }, (_, i) =>
        mk_app(`g-${14 - i}.desktop`, `G${14 - i}`, 'Game;')) }, state };
}
function verify_folder_synchronizer({ mk_child, mock_fs, mock_sys, state }, settings) {
    const mc = mk_child, rg = (s, c) => apply_auto_grouping_if_needed(mock_fs, s, new Set(), c, 'overflow-only', mc, settings);
    assert(rg(mock_sys, 12) && mc('coral-games').get_string('name') === 'Games' && sort_all_folders(mock_fs, mock_sys, false,
        mc) && mc('coral-games').get_strv('apps')[0] === 'g-0.desktop' && dissolve_coral_folders(mock_fs, mc) === 1 &&
        !state.children_ids.length, 'gsd');
    for (const [id, k, v] of [['coral-games', 'excluded-apps', ['g-0.desktop']], ['uuid-games', 'apps', ['stale.desktop',
        'g-2.desktop']], ['ghost-docs', 'apps', ['uninstalled.desktop']], ['YaST', 'categories', ['X-SuSE-YaST']]])
        mc(id).set_value(k, new GLib.Variant('as', v));
    assert(((state.children_ids = ['YaST', 'ghost-docs']), !rg(mock_sys, 16)) && ((state.children_ids = ['coral-games',
        'uuid-games', 'ghost-docs', 'YaST']), rg(mock_sys, 12)) && !mc('coral-games').get_strv('apps').includes(
        'g-0.desktop') && sort_all_folders(mock_fs, mock_sys, false, mc) && mc('uuid-games').get_strv('apps').includes(
        'stale.desktop') && state.children_ids.includes('ghost-docs') && state.children_ids.includes('YaST') &&
        (settings.set_excluded_from_auto_group(['g-1.desktop']), rg(mock_sys, 12),
        !mc('coral-games').get_strv('apps').includes('g-1.desktop')), 'excl & non-coral');
    (settings.reset_defaults(), mc('Utilities').set_string('name', 'Utilities'), mc('Utilities').set_value('apps',
        new GLib.Variant('as', ['keep-me.desktop'])), (state.children_ids = ['Utilities']));
    const u_sys = { lookup_app: (id) => ({ get_name: () => id }), get_installed: () => Array.from({ length: 14 }, (_, i) =>
        mk_app(`u-${i}.desktop`, `U${i}`, 'Archiving;')) }, inst = [{ get_id: () => JSON.parse('{') }, mk_app('g-1.desktop',
        'G1', 'Game;'), mk_app('g-2.desktop', 'G2', 'Game;')], f_list = [{ id: 'User', apps: ['stale.desktop', 'g-1.desktop',
        'g-2.desktop'], excluded: ['g-1.desktop'], categories: [] }, { id: 'CatF', apps: [], excluded: ['g-1.desktop'],
        categories: ['Game'] }];
    assert(rg(u_sys, 12) && Array.isArray(settings.managed_folder_merges().Utilities) && (settings.reset_defaults(),
        Array.isArray(settings.managed_folder_merges().Utilities)) && dissolve_coral_folders(mock_fs, mc, settings) >= 1 &&
        !Object.keys(settings.managed_folder_merges()).length && mc('Utilities').get_strv('apps').join(',') ===
        'keep-me.desktop' && (FS.refresh_folder_state(f_list, mock_sys, inst, new Set(['g-2.desktop'])),
        !FS.has_active_category_app(inst, ['Game'], ['g-1.desktop'], new Set(['g-2.desktop'])) &&
        !f_list[0].apps.length && !f_list[1].categories.length && ((f_list[1].categories = ['Game']), ((s2) =>
        `${FS.collect_loose_apps(inst, s2.folder_apps_set, new Set(), s2.category_folders).map((x) => x.id)}` ===
        'g-1.desktop')(FS.refresh_folder_state(f_list, mock_sys, inst, new Set())))), 'merge, unpack & loose');
}
function verify_perf_guards(settings) {
    let allocs = 0, ss = 0, reo = 0, pg = 0;
    const m = create_folder_mocks(), cache = FS.create_folder_cache((id) => (++allocs, m.mk_child(id))), vb = { _s: null,
        cls: new Set(), get_style: () => vb._s, set_style: (v) => ((ss += 1), (vb._s = v)), add_style_class_name: (c) =>
        vb.cls.add(c), remove_style_class_name: (c) => vb.cls.delete(c) }, dlg = { _viewBox: vb }, st = { _dirty: false },
        disp = { goToPage: () => (pg += 1) }, bump = () => (reo += 1);
    apply_auto_grouping_if_needed(m.mock_fs, m.mock_sys, new Set(), 12, 'overflow-only', cache, settings);
    assert((sort_all_folders(m.mock_fs, m.mock_sys, false, cache), cache.prune(['Utilities']), allocs === 1 &&
        !cache.map.has('coral-games') && !cache.map.size) && (apply_folder_dialog_style(dlg, settings),
        apply_folder_dialog_style(dlg, settings), ss === 1 && vb.cls.has('coral-folder-dialog')) && (clear_folder_dialog_style(
        dlg), clear_folder_dialog_style(dlg), ss === 2 && vb._s === null && !vb.cls.has('coral-folder-dialog')) &&
        !GR.handle_app_grid_open(st, disp, settings, bump) && reo === 0 && pg === 1 && ((st._dirty = true),
        GR.handle_app_grid_open(st, disp, settings, bump)) && reo === 1 && !st._dirty && !GR.handle_app_grid_open(st, disp,
        settings, bump) && reo === 1, 'perf guards');
}
function verify_grid_reconciler(settings) {
    const dead = new Set(), added = [], mk = (id, _dragging = false) =>
        ((o) => Object.assign(o, { destroy: () => dead.add(o) }))({ id, _dragging }), old = mk('fav.desktop'),
        ph = mk('fav.desktop'), dr = mk('fav.desktop', true), dd = GR.dedupe_loaded_apps, pos = new Map([[old, [0, 0]]]),
        mk_fld = (vis, next) => ((c) => ({ visible: vis, icon: { update: () => (icon_updates += 1) },
            view: { deletingFolder: false, _redisplay: () => (c = next), getAllItems: () => c } }))([]),
        f_empty = mk_fld(true, []), f_full = mk_fld(false, [ph]);
    let loaded = [], passes = 0, icon_updates = 0, pre_load_vis = null, t_len = -1;
    const view = { _orderedItems: [old], _items: new Map([['fav.desktop', old]]), _placeholder: ph,
        _folderIcons: [f_empty, f_full], _grid: { itemsPerPage: 24, getItemPosition: (ic) => pos.get(ic) || [-1, -1] },
        _addItem: (ic, pg, p) => [added.push(ic), view._items.set(ic.id, ic), pos.set(ic, [pg, p])],
        _moveItem: (ic, pg, p) => pos.set(ic, [pg, p]), _compareItems: (a, b) => a.id.localeCompare(b.id), emit() {},
        _removeItem: (ic) => [view._items.delete(ic.id), pos.delete(ic)], _loadApps: () => ((pre_load_vis =
        [f_empty.visible, f_full.visible]), passes === 0 && view._folderIcons.push(mk_fld(true, [ph])), ++passes === 2
        ? (view._redisplay(), loaded) : loaded), _redisplay: () => GR.run_coral_redisplay(view, settings, null, null,
        null, (v) => (t_len = v._folderIcons.length)) }, run = (list) => ((loaded = list), view._redisplay()),
        d_ic = mk('drag.desktop', true), c_ic = Array.from({ length: 16 }, (_, i) => mk(`c-${i + 10}.desktop`));
    assert(dd([old, ph], ph)[0] === ph && dd([ph, old], ph)[0] === ph && dd([dr, ph], ph)[0] === dr && dd([ph, dr], ph)[0] ===
        dr && (run([old, ph]), dead.has(old) && view._orderedItems[0] === ph && pos.has(ph) && !pre_load_vis[0] &&
        pre_load_vis[1] && !f_empty.visible && f_full.visible && icon_updates === 2 && t_len === 3) && (run([ph,
        mk('b.desktop')], (view._placeholder = null)), passes === 3 && view._orderedItems.length === 2 &&
        !view._coral_redisplaying) && ((view._orderedItems.push(d_ic), view._items.set(d_ic.id, d_ic), pos.set(d_ic, [0, 2]),
        added.length = 0), run([ph]), !dead.has(d_ic) && view._orderedItems.includes(d_ic) && !added.includes(d_ic)) &&
        (run([ph, d_ic], (d_ic._dragging = false)), !added.includes(d_ic) && view._orderedItems.includes(d_ic) &&
        GR.reconcile_grid_diff(view, view._orderedItems.slice(), [ph]).size === 0 && dead.has(d_ic)) &&
        (settings.set_grid_columns(5), settings.set_grid_rows(3), run(c_ic), settings.reset_defaults(),
        pos.get(c_ic[15])?.[0] === 1 && pos.get(c_ic[15])?.[1] === 0), 'reconciler, tint, drag & density');
}
async function verify_gtk_pages(ext_settings, s) {
    try {
        const Gtk = (await import('gi://Gtk?version=4.0')).default, Adw = (await import('gi://Adw?version=1')).default;
        if (!Gtk.init_check() || (Adw.init(), false)) return;
        const signals = [], cleanups = [], page_f = build_folder_styling_page(ext_settings, s, signals, cleanups),
            page_a = build_about_page(), gres = '/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource',
            walk_labels = (w) => {
                if (!w) return;
                if (w instanceof Gtk.Label) assert(!(w.get_text() || '').includes('&amp;') && (!w.get_visible() ||
                    (w.get_text() || '').trim().length > 0), `Bad Gtk.Label: ${w.get_text()}`);
                if (w instanceof Gtk.Button && w.get_label() === 'Sync Suite Color') sync_btn = w;
                else if (w instanceof Gtk.Button && w.get_label() === 'Sync Border Geometry') geom_btn = w;
                for (let c = w.get_first_child?.(); c; c = c.get_next_sibling?.()) walk_labels(c);
            };
        let root_to_walk = [page_f, page_a], sync_btn = null, geom_btn = null;
        if (Gio.File.new_for_path(gres).query_exists(null)) {
            const { default: CoralPrefs } = (Gio.resources_register(Gio.Resource.load(gres)),
                await import('../shell/prefs.js')), p = Object.create(CoralPrefs.prototype), w = new Adw.PreferencesWindow();
            root_to_walk = ((p.getSettings = () => ext_settings), p.fillPreferencesWindow(w), [w]);
        }
        for (const r of [page_f, ...root_to_walk]) walk_labels(r);
        assert(page_f.get_title() === 'Folder Styling' && page_a.get_title() === 'About & Support' && (!sync_btn ||
            (sync_btn.emit('clicked'), sync_btn.emit('clicked'), /^Synced \(\d+\)$/.test(sync_btn.get_label()) &&
            (!geom_btn || (geom_btn.emit('clicked'), /^Synced \(\d+\)$/.test(geom_btn.get_label()))) &&
            (cleanups.forEach((fn) => fn()), sync_btn.get_label() === 'Sync Suite Color'))) && (s.set_auto_group_overflow(
            false), s.set_show_folder_border(false), s.reset_defaults(), !ext_settings.get_user_value(
            'auto-group-overflow') && !ext_settings.get_user_value('show-folder-border')), 'gtk');
        for (const [obj, sig] of signals) obj.disconnect(sig);
    } catch (e) { if (String(e).includes('Verification failed')) throw e; }
}
function verify_density_sync(s) {
    let rel = 0, best = 0;
    const lm = { columns_per_page: 6, rows_per_page: 4, _pageWidth: 900, _pageHeight: 700, pagePadding: { left: 10,
        right: 10, top: 10, bottom: 10 } }, gd = { _gridModes: [{ columns: 6, rows: 4 }, { columns: 8, rows: 3 }],
        _currentMode: 1, layout_manager: lm, get_size: () => [0, 0], queue_relayout: () => (rel += 1),
        _findBestModeForSize: () => ((best += 1), (gd._currentMode = 1), (lm.columns_per_page = 8)) };
    assert((s.set_grid_columns(1), s.set_grid_rows(1), sync_grid_density({ _grid: gd }, s, false), gd._currentMode === 0 &&
        lm.columns_per_page === 2 && lm.rows_per_page === 2 && lm._pageWidth === 0 && gd._gridModes[0].columns === 2 &&
        gd._gridModes[0].rows === 2 && rel === 1) && (sync_grid_density({ _grid: gd }, s, true), gd._currentMode === -1 &&
        lm.columns_per_page === 6 && lm.rows_per_page === 4 && gd._gridModes.length === 2 && best === 0) && ((gd.get_size =
        () => [1200, 800]), s.set_grid_columns(4), sync_grid_density({ _grid: gd }, s, false), sync_grid_density({ _grid: gd },
        s, true), s.reset_defaults(), best === 1 && lm.columns_per_page === 8), 'dens');
}
function verify_app_uninstall() {
    const dd = '/home/a', ud = `${dd}/applications`, par = AU.parse_flatpak_ref, ro = { user_data_dir: dd, usr_readonly: true },
        cls = AU.classify_uninstall_target, fp_u = `${dd}/flatpak/exports/share/applications/b.desktop`,
        det = AU.build_software_details_params, loc = `${ud}/custom.desktop`, sys = '/usr/share/applications/c.desktop',
        fp_s = '/var/lib/flatpak/exports/share/applications/a.desktop', ex_s = 'flatpak run --branch=stable --arch=x86_64 x.id';
    const [t1, t2] = [cls('org.mozilla.firefox.desktop', fp_s, ud, true, { x_flatpak: 'org.mozilla.firefox',
        exec_line: ex_s, ...ro }), cls('b.desktop', fp_u, ud, true, { exec_line: 'flatpak run --arch=x86_64 b.id', ...ro })];
    assert(t1.mode === 'flatpak-system' && t1.ref === 'app/org.mozilla.firefox/x86_64/stable' && t1.label === 'Uninstall…'
        && t2.mode === 'gnome-software' && t2.label === 'Uninstall in Software…' && cls('c.desktop', sys, ud, true, ro).mode
        === 'none' && cls('c.desktop', sys, ud, true, { user_data_dir: dd, usr_readonly: false }).mode === 'gnome-software'
        && cls('c.desktop', loc, `${ud}/`, false).mode === 'trash-desktop' && !par(fp_s, '..', ex_s, dd)
        && !par(fp_s, 'a.b', '--arch=..', dd) && det('x')?.flat().join(':') === 'details:x:' && !det(' '), 'au');
}
const ws = create_test_workspace();
(verify_settings_and_clamping(ws.settings), verify_density_sync(ws.settings), verify_grid_reconciler(ws.settings),
    verify_perf_guards(ws.settings), verify_grid_and_categories(), verify_overflow_planner(), verify_app_uninstall(),
    await (verify_folder_synchronizer(create_folder_mocks(), ws.settings), verify_gtk_pages(ws.ext_settings, ws.settings)),
    [ws.suite_comp, Gio.File.new_for_path(ws.suite_dir), gfile(ws.tmp_dir, 'coral@studio2201.github.io'), ws.dst_xml, gfile(
    ws.tmp_dir, 'gschemas.compiled'), Gio.File.new_for_path(ws.tmp_dir)].forEach((f) => f.delete(null)), print('OK: passed.'));
