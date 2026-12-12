# AGENTS.md — Coral Architectural Invariants & Engineering Standards

## 1. Global Engineering Philosophy

Coral (`coral@studio2201.github.io`) is built on four uncompromising engineering pillars:

1. **Linus Torvalds' "Good Taste"**: Eliminate special-case branching through clean data representation (immutable frozen category tables, pure alphabetical comparators, and deterministic greedy overflow-page prevention planning).
2. **UNIX Philosophy**: Each module ("page") does one thing well, composes cleanly via explicit ES2022 imports, and avoids hidden global state.
3. **NASA JPL Power-of-10 Safety Rules**:
   - All category bucket evaluations (`category_catalog.js` / `auto_grouper.js`), folder-children traversals (`folder_store.js` / `folder_sorter.js`), and AppGrid item comparisons (`grid_sorter.js`) enforce explicit upper iteration bounds (`MAX_GRID_APPS = 512`, `MAX_FOLDERS = 64`).
   - Zero dynamic code evaluation (`eval`, `Function`) and zero external subprocesses (`Gio.Subprocess`, `GLib.spawn_*`) in the compositor.
   - All `GLib.timeout_add` sources are deterministically named via `GLib.Source.set_name_by_id` and removed on teardown.
4. **OWASP Zero-Trust & Multi-Distro Security**:
   - Zero shell subprocesses or network calls; integrates natively with `systemd-logind` lock/suspend and `org.gnome.desktop.app-folders` GSettings across Fedora, Debian, Ubuntu, Arch, openSUSE, and NixOS.
   - Zero module-scope compositor access (`Main.overview._overview._controls` is accessed strictly inside `enable()`).

---

## 2. The Page Rule & Directory Density (Enforced by `tests/test_refusal.js`)

- **File Line Bounds**: Every `.js` source file in the repository (`core/`, `shell/`, `tests/`) **must** be between **16 and 256 lines** (`16..=256`), every line **must** be at most **128 characters** (`<= 128`), and the repository **must** hold at most **32 `.js` pages** in total (**18** today).
- **Directory Density**: Every directory in the repository (`root`, `core/`, `shell/`, `tests/`, and all subdirectories) **must** contain **at most 8 visible entries** (`<= 8`).
- **Banned Generic Names**: Generic grab-bag names (`util`, `utils`, `lib`, `helper`, `helpers`, `common`, `misc`, `shared`, `base`, `core`, `types`, `mod`) are strictly forbidden, the single exception being the repository-root `core/` domain tree that the openOODA anatomy mandates.
- **2-Line SPDX + Concise Module Header**:
   - Line 1 of every `.js` file must be `// SPDX-License-Identifier: GPL-3.0-or-later`.
   - Line 2 of every `.js` file must be a concise single-line module description (`// <Concise module description>`).

---

## 3. Process-Boundary & GNOME Shell / EGO Lifecycle Invariants (`tests/test_refusal.js`)

- **ES2022 Strictness**: Zero `var` declarations (`const`/`let` only) and zero loose equality operators (`===`/`!==` only).
- **Process Boundary Separation**: `shell/prefs.js` runs in the GTK4 `gnome-extensions-app` process. Neither `prefs.js` nor any module in its import chain (`core/grid/grid_sorter.js`, `core/grid/category_catalog.js`, `core/grid/auto_grouper.js`, `shell/grid/folder_store.js`, `shell/grid/folder_sorter.js`, `core/ui/folder_style.js`, `core/ui/settings/gsettings.js`, `shell/ui/settings/color.js`, `shell/ui/settings/prefs_pages.js`, `shell/ui/settings/folder_page.js`, `shell/ui/settings/about_page.js`, `shell/ui/settings/grid_page.js`) may import compositor-only typelibs (`gi://Meta`, `gi://Clutter`, `gi://St`, `gi://Shell`, `resource:///org/gnome/shell/*`).
- **Deterministic EGO Teardown**: `shell/extension.js` performs zero top-level work at import time and deterministically cleans up all `InjectionManager` overrides, `connectObject` listeners, named `GLib` timers, and loaded stylesheets on `disable()`.

---

## 4. Functional Page Map

### Verification & Test Suite (`tests/` — 2 pages)
- [`tests/test_functional.js`](tests/test_functional.js): Headless behavioural suite covering settings defaults and clamping, grid comparators, category classification, the overflow planner, the App Folder synchronizer, and the GTK4 / Libadwaita preference pages (`gjs -m tests/test_functional.js`).
- [`tests/test_refusal.js`](tests/test_refusal.js): Zero-dependency GJS architectural lint, Page Rule (`16..=256` lines, `<= 128` chars/line, `<= 32` pages, `<= 8` entries/dir), process-boundary check, and GTK4/Libadwaita Preferences inspection (`gjs -m tests/test_refusal.js`).

### GNOME Shell Extension (`core/` + `shell/` — 16 JS pages across 2 domain trees)
- **Root Entrypoints**:
  - [`shell/extension.js`](shell/extension.js): `CoralExtension extends Extension` EGO lifecycle entrypoint.
  - [`shell/prefs.js`](shell/prefs.js): `CoralPreferences extends ExtensionPreferences` 3-tab GTK4 / Libadwaita preferences UI entrypoint that composes the Grid & Auto-Groups, Folder Styling, and About & Support pages.
- **App Grid, Smart Auto-Grouper & Folder Sorting Engine (`core/grid/` + `shell/grid/` — 7 pages)**:
  - [`grid_manager.js`](shell/grid/grid_manager.js): Lifecycle coordinator, Overview/AppSystem/GSettings signals, the named `[coral] reorder-grid` timer, and the reset-page-on-open handler.
  - [`grid_sorter.js`](core/grid/grid_sorter.js): Pure alphabetical and folder-position comparators (`alphabetical_compare`, `compare_grid_items`, `sort_desktop_ids_by_name`).
  - [`category_catalog.js`](core/grid/category_catalog.js): `MAX_FOLDERS`, frozen Freedesktop `.desktop` `CATEGORY_BUCKETS`, `parse_desktop_categories`, and `classify_app_category`.
  - [`auto_grouper.js`](core/grid/auto_grouper.js): Pure greedy overflow-page prevention planner (`plan_overflow_grouping`).
  - [`folder_store.js`](shell/grid/folder_store.js): GTK4-safe `org.gnome.desktop.app-folders` reader, active-folder state tracker, and loose-app collector.
  - [`folder_sorter.js`](shell/grid/folder_sorter.js): `org.gnome.desktop.app-folders` synchronizer, alphabetical folder-content sorter, and `dissolve_coral_folders()` unpacker.
  - [`grid_redisplay.js`](shell/grid/grid_redisplay.js): `AppDisplay` `InjectionManager` patcher (`patch_app_display`), `_compareItems`/`_redisplay`/`_loadApps`/`addFolderDialog` overrides, and folder dialog style synchronization (`sync_folder_dialogs_style`).
- **UI, Folder Styling & Settings (`core/ui/` + `shell/ui/` — 7 JS pages + stylesheet)**:
  - [`folder_style.js`](core/ui/folder_style.js), [`stylesheet.css`](shell/ui/stylesheet.css)
  - `core/ui/settings/`: [`gsettings.js`](core/ui/settings/gsettings.js)
  - `shell/ui/settings/`: [`color.js`](shell/ui/settings/color.js)
  - `shell/ui/settings/`: [`prefs_pages.js`](shell/ui/settings/prefs_pages.js) shared preference row builders and accent border presets
  - `shell/ui/settings/`: [`folder_page.js`](shell/ui/settings/folder_page.js) Folder Styling page, [`about_page.js`](shell/ui/settings/about_page.js) About & Support page, [`grid_page.js`](shell/ui/settings/grid_page.js) Grid & Auto-Groups page
