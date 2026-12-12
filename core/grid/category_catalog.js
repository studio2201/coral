// SPDX-License-Identifier: GPL-3.0-or-later
// Freedesktop .desktop category bucket definitions and app category classifier.

export const MAX_FOLDERS = 64;

export const CATEGORY_BUCKETS = Object.freeze([
    Object.freeze({
        key: 'games',
        coral_id: 'coral-games',
        label: 'Games',
        aliases: Object.freeze(['games', 'game']),
        categories: Object.freeze(['Game', 'ArcadeGame', 'ActionGame', 'RolePlaying', 'Simulation', 'StrategyGame']),
    }),
    Object.freeze({
        key: 'development',
        coral_id: 'coral-development',
        label: 'Development',
        aliases: Object.freeze(['development', 'developer', 'programming']),
        categories: Object.freeze(['Development', 'IDE', 'Building', 'Debugger', 'RevisionControl', 'WebDevelopment']),
    }),
    Object.freeze({
        key: 'media',
        coral_id: 'coral-media',
        label: 'Media & Graphics',
        aliases: Object.freeze(['media & graphics', 'graphics & media', 'graphics', 'media', 'sound & video']),
        categories: Object.freeze([
            'AudioVideo', 'Audio', 'Video', 'Music', 'Player', 'Recorder',
            'Graphics', '2DGraphics', '3DGraphics', 'Photography', 'VectorGraphics', 'RasterGraphics',
        ]),
    }),
    Object.freeze({
        key: 'internet',
        coral_id: 'coral-internet',
        label: 'Internet & Social',
        aliases: Object.freeze(['internet & social', 'internet', 'network', 'web']),
        categories: Object.freeze([
            'Network', 'WebBrowser', 'Email', 'InstantMessaging', 'Chat', 'IRCClient',
            'FileTransfer', 'P2P', 'RemoteAccess', 'Feed', 'VideoConference',
        ]),
    }),
    Object.freeze({
        key: 'office',
        coral_id: 'coral-office',
        label: 'Office',
        aliases: Object.freeze(['office', 'productivity']),
        categories: Object.freeze([
            'Office', 'WordProcessor', 'Spreadsheet', 'Presentation', 'Calendar',
            'ContactManagement', 'Finance', 'ProjectManagement', 'Publishing', 'Viewer',
        ]),
    }),
    Object.freeze({
        key: 'science',
        coral_id: 'coral-science',
        label: 'Science & Docs',
        aliases: Object.freeze(['science & docs', 'documentation', 'science', 'education']),
        categories: Object.freeze(['Science', 'Education', 'Documentation', 'Math', 'Astronomy', 'Chemistry']),
    }),
    Object.freeze({
        key: 'system',
        coral_id: 'coral-system',
        label: 'System',
        aliases: Object.freeze(['system', 'x-gnome-shell-system.directory', 'settings']),
        categories: Object.freeze([
            'System', 'Settings', 'Monitor', 'PackageManager', 'Security', 'HardwareSettings', 'TerminalEmulator',
        ]),
    }),
    Object.freeze({
        key: 'utilities',
        coral_id: 'coral-utilities',
        label: 'Utilities',
        aliases: Object.freeze(['utilities', 'x-gnome-shell-utilities.directory']),
        categories: Object.freeze([
            'X-GNOME-Utilities', 'Archiving', 'Compression', 'FileTools', 'Calculator', 'FileManager',
        ]),
    }),
    Object.freeze({
        key: 'accessories',
        coral_id: 'coral-accessories',
        label: 'Accessories',
        aliases: Object.freeze(['accessories', 'utility']),
        categories: Object.freeze(['Utility', 'Accessibility', 'Clock', 'TextEditor']),
    }),
]);

export const CATEGORY_BUCKET_MAP = new Map();
const BUCKET_ORDER = new Map();
for (let i = 0; i < CATEGORY_BUCKETS.length; i += 1) {
    const bucket = CATEGORY_BUCKETS[i];
    BUCKET_ORDER.set(bucket.key, i);
    for (let j = 0; j < bucket.categories.length; j += 1) {
        CATEGORY_BUCKET_MAP.set(bucket.categories[j], bucket);
    }
}

export function parse_desktop_categories(categories_raw) {
    if (Array.isArray(categories_raw)) {
        return categories_raw.map((c) => String(c ?? '').trim()).filter((c) => c.length > 0);
    }
    if (typeof categories_raw !== 'string' || categories_raw.length === 0) return [];
    return categories_raw.split(';').map((c) => c.trim()).filter((c) => c.length > 0);
}

export function classify_app_category(categories_raw) {
    const tokens = Array.isArray(categories_raw) ? categories_raw : parse_desktop_categories(categories_raw);
    let best = null;
    let best_idx = CATEGORY_BUCKETS.length;
    for (let i = 0; i < tokens.length; i += 1) {
        const bucket = CATEGORY_BUCKET_MAP.get(tokens[i]);
        if (!bucket) continue;
        const idx = BUCKET_ORDER.get(bucket.key);
        if (idx < best_idx) {
            best = bucket;
            best_idx = idx;
            if (best_idx === 0) break;
        }
    }
    return best;
}
