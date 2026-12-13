import type { LangPack } from '../index'

/** Русский. Непереведённые ключи показываются по-китайски. */
const pack: LangPack = {
  code: 'ru',
  nativeName: 'Русский',
  englishName: 'Russian',
  messages: {
    'menu.file': 'Файл',
    'menu.edit': 'Правка',
    'menu.track': 'Дорожка',
    'menu.analyze': 'Анализ',
    'menu.view': 'Вид',
    'menu.settings': 'Настройки',
    'menu.personalize': 'Оформление…',
    'menu.about': 'О Kagami Studio…',

    'settings.title': 'Настройки',
    'settings.cat.language': 'Язык',
    'settings.cat.keys': 'Горячие клавиши',
    'settings.cat.pitch': 'Модель высоты тона',
    'settings.cat.memory': 'Память',
    'settings.cat.test': 'Тесты и журналы',

    'lang.title': 'Язык интерфейса',
    'lang.hint': 'Применяется сразу. Переведены меню, настройки и общие кнопки; непереведённые места остаются на китайском.',
    'lang.packHint': 'Языковые пакеты подключаемые: положите новый файл в src/i18n/packs/, и он появится в этом списке.',
    'lang.current': 'Текущий язык',

    'keys.title': 'Запись сочетаний клавиш',
    'keys.hint': 'Меняется только отображение в меню и подсказках, а не сами клавиши — обе записи работают на любой платформе.',
    'keys.auto': 'Авто',
    'keys.autoFollow': 'Как в системе',
    'keys.autoOff': 'Выкл.',
    'keys.current': 'Определено: {platform}',

    'pitch.title': 'Модель высоты тона',
    'pitch.hint': 'Выбирает модель CREPE для «Определить линию высоты вокала». Быстрая и точная различаются числом параметров в 45 раз; раньше выбор зависел от наличия GPU, теперь его можно задать вручную.',
    'pitch.auto': 'Авто',
    'pitch.autoHint': 'По наличию GPU',
    'pitch.tiny': 'Быстрая',
    'pitch.tinyHint': '0,49 млн параметров',
    'pitch.full': 'Точная',
    'pitch.fullHint': '22,2 млн параметров',

    'mem.title': 'Ограничение памяти',
    'mem.hint': 'Задаёт предел памяти для этой программы. При превышении запущенные задачи разделения отменяются, подпроцесс завершается и память возвращается системе. Затрагиваются только процессы, запущенные этой программой.',
    'mem.enable': 'Включить ограничение',
    'mem.limit': 'Максимальный объём памяти',
    'mem.unset': 'Не задан',
    'mem.recommend': 'Рекомендуемое ({value})',
    'mem.current': 'Текущая память',
    'mem.total': 'Всего в системе',
    'mem.available': 'Свободно в системе',
    'mem.self': 'Эта программа',
    'mem.children': '(основной {self} + подпроцессов: {count})',
    'mem.limitRow': 'Предел',
    'mem.disabled': 'Выключено',
    'mem.over': 'Предел превышен — задачи разделения будут отменены.',
    'mem.history': 'Срабатываний: {count}',
    'mem.readError': 'Не удаётся получить состояние памяти (сервер не запущен или планшет подключён к ПК).',
    'mem.writeError': 'Не удалось сохранить: {error}',
    'mem.scaleMin': '512 МБ',
    'mem.scaleMax': '{value} (всего в системе)',

    'test.title': 'Тесты и журналы',
    'test.mode': 'Режим тестирования',
    'test.modeHint': 'Пишет журналы и вывод консоли в фоне; сохраняется между запусками',
    'test.openLog': 'Открыть журнал ({count})',

    'common.close': 'Закрыть',
    'common.done': 'Готово',
    'common.reset': 'Сбросить',
  },
}

export default pack
