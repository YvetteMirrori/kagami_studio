import type { LangPack } from '../index'
import ui from '../ui/en'

/** English. 缺的键回落到 zh-CN。 */
const pack: LangPack = {
  code: 'en',
  nativeName: 'English',
  englishName: 'English',
  messages: {
    'menu.file': 'File',
    'menu.edit': 'Edit',
    'menu.track': 'Track',
    'menu.analyze': 'Analyze',
    'menu.view': 'View',
    'menu.settings': 'Settings',
    'menu.personalize': 'Personalize…',
    'menu.about': 'About Kagami Studio…',

    'settings.title': 'Settings',
    'settings.cat.language': 'Language',
    'settings.cat.keys': 'Shortcuts',
    'settings.cat.pitch': 'Pitch model',
    'settings.cat.memory': 'Memory',
    'settings.cat.test': 'Testing & logs',

    'lang.title': 'Interface language',
    'lang.hint': 'Applies immediately. Translation covers menus, settings and common buttons; untranslated text falls back to Chinese.',
    'lang.packHint': 'Language packs are pluggable: drop a new pack file into src/i18n/packs/ and it shows up in this list.',
    'lang.current': 'Current language',

    'keys.title': 'Shortcut notation',
    'keys.hint': 'Only changes how shortcuts are displayed in menus and tooltips, not which keys work — both notations work on every platform.',
    'keys.auto': 'Auto',
    'keys.autoFollow': 'Follow system',
    'keys.autoOff': 'Off',
    'keys.current': 'Detected: {platform}',

    'pitch.title': 'Pitch model',
    'pitch.hint': 'Chooses which CREPE model the vocal pitch line uses. The fast and accurate models differ 45× in parameter count; this used to be picked by GPU availability, now you can override it.',
    'pitch.auto': 'Auto',
    'pitch.autoHint': 'Follow GPU',
    'pitch.tiny': 'Fast',
    'pitch.tinyHint': '0.49M params',
    'pitch.full': 'Accurate',
    'pitch.fullHint': '22.2M params',

    'mem.title': 'Memory wall',
    'mem.hint': 'Sets a memory ceiling for this program. When exceeded, running separation tasks are cancelled and their subprocess exits, returning the memory to the OS. Only processes started by this program are affected.',
    'mem.enable': 'Enable memory wall',
    'mem.limit': 'Maximum memory control',
    'mem.unset': 'Not set',
    'mem.recommend': 'Use recommended ({value})',
    'mem.current': 'Current memory',
    'mem.total': 'System total',
    'mem.available': 'System available',
    'mem.self': 'This program',
    'mem.children': '(main {self} + {count} subprocesses)',
    'mem.limitRow': 'Limit',
    'mem.disabled': 'Disabled',
    'mem.over': 'Over the limit — running separation tasks will be cancelled.',
    'mem.history': 'Triggered ({count} times)',
    'mem.readError': 'Cannot read memory status (backend not running, or tablet connected to a PC).',
    'mem.writeError': 'Failed to save: {error}',
    'mem.scaleMin': '512 MB',
    'mem.scaleMax': '{value} (system total)',

    'test.title': 'Testing & logs',
    'test.mode': 'Test mode',
    'test.modeHint': 'Records logs and console output in the background; persists across restarts',
    'test.openLog': 'View logs ({count})',

    'common.close': 'Close',
    'common.done': 'Done',
    'common.reset': 'Reset',
  },
  ui,
}

export default pack
