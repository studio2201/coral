// SPDX-License-Identifier: GPL-3.0-or-later
// 3-tab GTK4 / Libadwaita preferences UI for Coral App Grid, Smart Auto-Groups, and Folder Styling.

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { ExtensionSettings } from '../core/ui/settings/gsettings.js';
import { build_about_page } from './ui/settings/about_page.js';
import { build_folder_styling_page } from './ui/settings/folder_page.js';
import { build_grid_and_autogroups_page } from './ui/settings/grid_page.js';

export default class CoralPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const ext_settings = this.getSettings();
        const settings = new ExtensionSettings(ext_settings);
        const signals = [];
        const cleanups = [];
        window.set_default_size(760, 680);
        window.add(build_grid_and_autogroups_page(ext_settings, settings, signals));
        window.add(build_folder_styling_page(ext_settings, settings, signals, cleanups));
        window.add(build_about_page(this.metadata?.['version-name']));
        const cleanup = () => {
            for (const [obj, sig] of signals) obj.disconnect(sig);
            signals.length = 0;
            for (const fn of cleanups) fn();
            cleanups.length = 0;
        };
        window.connect('close-request', () => {
            cleanup();
            return false;
        });
        window.connect('unmap', cleanup);
        window.connect('destroy', cleanup);
    }
}
