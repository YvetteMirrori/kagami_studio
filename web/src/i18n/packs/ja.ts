import type { LangPack } from '../index'

/** 日本語。未訳のキーは中国語にフォールバックします。 */
const pack: LangPack = {
  code: 'ja',
  nativeName: '日本語',
  englishName: 'Japanese',
  messages: {
    'menu.file': 'ファイル',
    'menu.edit': '編集',
    'menu.track': 'トラック',
    'menu.analyze': '解析',
    'menu.view': '表示',
    'menu.settings': '設定',
    'menu.personalize': 'カスタマイズ…',
    'menu.about': 'Kagami Studio について…',

    'settings.title': '設定',
    'settings.cat.language': '言語',
    'settings.cat.keys': 'ショートカット',
    'settings.cat.pitch': 'ピッチモデル',
    'settings.cat.memory': 'メモリ',
    'settings.cat.test': 'テストとログ',

    'lang.title': '表示言語',
    'lang.hint': 'すぐに反映されます。メニュー・設定・共通ボタンのみ翻訳済みで、未翻訳の箇所は中国語のまま表示されます。',
    'lang.packHint': '言語パックは差し替え可能です。src/i18n/packs/ にファイルを置くとこの一覧に追加されます。',
    'lang.current': '現在の言語',

    'keys.title': 'ショートカットの表記',
    'keys.hint': 'メニューやヒントでの表記だけが変わり、実際のキー操作は変わりません。どちらの表記も全プラットフォームで使えます。',
    'keys.auto': '自動',
    'keys.autoFollow': 'システムに従う',
    'keys.autoOff': 'オフ',
    'keys.current': '判定結果：{platform}',

    'pitch.title': 'ピッチモデル',
    'pitch.hint': '「ボーカルのピッチラインを解析」で使う CREPE モデルを選びます。高速版と高精度版ではパラメータ数が 45 倍違います。以前は GPU の有無で自動選択していましたが、手動で指定できるようになりました。',
    'pitch.auto': '自動',
    'pitch.autoHint': 'GPU に追従',
    'pitch.tiny': '高速',
    'pitch.tinyHint': '0.49M パラメータ',
    'pitch.full': '高精度',
    'pitch.fullHint': '22.2M パラメータ',

    'mem.title': 'メモリ上限',
    'mem.hint': 'このアプリにメモリの上限を設定します。超えると実行中の分離タスクを取り消し、サブプロセスが終了してメモリを OS に返します。このアプリが起動したプロセスだけが対象で、他のソフトには影響しません。',
    'mem.enable': 'メモリ上限を有効にする',
    'mem.limit': '最大メモリの制御',
    'mem.unset': '未設定',
    'mem.recommend': '推奨値を使う（{value}）',
    'mem.current': '現在のメモリ',
    'mem.total': 'システム合計',
    'mem.available': 'システム空き',
    'mem.self': 'このアプリ',
    'mem.children': '（本体 {self} ＋ サブプロセス {count} 個）',
    'mem.limitRow': '上限',
    'mem.disabled': '無効',
    'mem.over': '上限を超えています。実行中の分離タスクは取り消されます。',
    'mem.history': '発動履歴（{count} 回）',
    'mem.readError': 'バックエンドのメモリ状態を取得できません（バックエンド未起動、またはタブレットが PC に接続するモード）。',
    'mem.writeError': '設定を保存できませんでした：{error}',
    'mem.scaleMin': '512 MB',
    'mem.scaleMax': '{value}（本機の合計）',

    'test.title': 'テストとログ',
    'test.mode': 'テストモード',
    'test.modeHint': 'バックグラウンドでログとコンソール出力を記録します。再起動後も残ります',
    'test.openLog': 'ログを見る（{count} 件）',

    'common.close': '閉じる',
    'common.done': '完了',
    'common.reset': '既定値に戻す',
  },
}

export default pack
