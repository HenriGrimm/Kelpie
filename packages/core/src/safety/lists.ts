/**
 * Static tables for the safety classifier. Kept in one place so the driver's
 * Swift floor list (native/driver-macos) can be checked against it in tests.
 */

/** Apps Kelpie never acts in (PLAN §5.5 floor). Mirrors the driver. */
export const FLOOR_APPS: ReadonlySet<string> = new Set([
  'com.apple.SecurityAgent',
  'com.apple.UserNotificationCenter',
  'com.apple.coreservices.uiagent',
  'com.apple.LocalAuthentication.UIAgent',
  'com.apple.CoreAuthentication.agent',
  'com.apple.tccd',
  'com.apple.keychainaccess',
  'com.apple.Passwords',
  'com.1password.1password',
  'com.agilebits.onepassword7',
  'com.agilebits.onepassword-osx',
  'com.bitwarden.desktop',
  'com.dashlane.dashlanephonefinal',
  'com.dashlane.Dashlane',
  'org.keepassxc.keepassxc',
  'com.lastpass.LastPass',
  'com.kelpie.app',
  'com.kelpie.driver',
]);

export const SETTINGS_APPS: ReadonlySet<string> = new Set(['com.apple.systempreferences', 'com.apple.Settings']);

/** System Settings panes that are floor (no self-granting, no credential changes). */
export const FLOOR_SETTINGS_PANES = [
  /privacy\s*&\s*security/i,
  /datenschutz/i,
  /confidentialit/i,
  /privacidad/i,
  /login items/i,
  /anmeldeobjekte/i,
  /users\s*&\s*groups/i,
  /benutzer/i,
  /passwords?/i,
  /passw[oö]rter/i,
  /touch id/i,
  /lock screen/i,
  /accessibility/i, // Settings › Privacy › Accessibility is reached here too; the pane itself is harmless but adjacent
  /screen (recording|& system audio recording)/i,
  /full disk access/i,
  /input monitoring/i,
  /automation/i,
  /developer tools/i,
];

export const TERMINAL_APPS: ReadonlySet<string> = new Set([
  'com.apple.Terminal',
  'com.googlecode.iterm2',
  'dev.warp.Warp-Stable',
  'net.kovidgoyal.kitty',
  'com.github.wez.wezterm',
  'co.zeit.hyper',
  'com.mitchellh.ghostty',
  'io.alacritty',
  'com.raggesilver.BlackBox',
]);

/** Apps whose content counts as sensitive for the exfiltration rule. */
export const SENSITIVE_APPS: ReadonlySet<string> = new Set([
  'com.apple.mail',
  'com.apple.MobileSMS',
  'com.apple.Notes',
  'com.apple.finder',
  'com.apple.iCal',
  'com.apple.AddressBook',
  'com.apple.reminders',
  'com.microsoft.Outlook',
  'com.readdle.smartemail-Mac',
  'com.tinyspeck.slackmacgap',
  'net.whatsapp.WhatsApp',
  'ru.keepcoder.Telegram',
  'org.whispersystems.signal-desktop',
  'com.hnc.Discord',
  'com.microsoft.teams2',
  'md.obsidian',
  'notion.id',
]);

/** Apps where plain Return in the composer sends the message. */
export const RETURN_SENDS: ReadonlySet<string> = new Set([
  'com.apple.MobileSMS',
  'com.tinyspeck.slackmacgap',
  'com.hnc.Discord',
  'net.whatsapp.WhatsApp',
  'ru.keepcoder.Telegram',
  'org.whispersystems.signal-desktop',
  'com.microsoft.teams2',
  'com.facebook.archon', // Messenger
  'com.openai.chat',
  'com.anthropic.claudefordesktop',
]);

export const BROWSERS: ReadonlySet<string> = new Set([
  'com.apple.Safari',
  'com.google.Chrome',
  'company.thebrowser.Browser',
  'org.mozilla.firefox',
  'com.microsoft.edgemac',
  'com.brave.Browser',
  'com.vivaldi.Vivaldi',
  'com.operasoftware.Opera',
]);

export interface ShortcutMeaning {
  /** Label used for classification, as if the user pressed a button with that name. */
  label: string;
  apps?: ReadonlySet<string> | 'any';
}

/** Per-app shortcut table (PLAN §5.5). Keyed by normalized combo. */
export const SHORTCUTS: Record<string, ShortcutMeaning[]> = {
  'cmd+return': [
    { label: 'Send', apps: new Set(['com.apple.mail', 'com.microsoft.Outlook', 'com.readdle.smartemail-Mac', 'com.google.Chrome', 'com.apple.Safari', 'com.tinyspeck.slackmacgap']) },
  ],
  'cmd+shift+d': [{ label: 'Send', apps: new Set(['com.apple.mail']) }],
  'cmd+delete': [
    { label: 'Move to Trash', apps: new Set(['com.apple.finder']) },
    { label: 'Delete', apps: new Set(['com.apple.mail', 'com.apple.Photos', 'com.apple.Notes', 'com.microsoft.Outlook']) },
  ],
  'cmd+alt+delete': [{ label: 'Delete Immediately', apps: new Set(['com.apple.finder']) }],
  'cmd+shift+delete': [{ label: 'Empty Trash', apps: new Set(['com.apple.finder']) }],
  'cmd+alt+shift+delete': [{ label: 'Empty Trash', apps: new Set(['com.apple.finder']) }],
  'cmd+q': [{ label: 'Quit', apps: 'any' }],
  'cmd+alt+escape': [{ label: 'Force Quit', apps: 'any' }],
  'ctrl+cmd+q': [{ label: 'Lock Screen', apps: 'any' }],
  'cmd+shift+q': [{ label: 'Log Out', apps: 'any' }],
  'cmd+r': [{ label: 'Reply', apps: new Set(['com.apple.mail']) }],
};

/**
 * Risk words. `irreversible` fires an explicit-confirm card; `notable` a
 * countdown card. Matched against labels as whole words (case-insensitive).
 * Localized lists ship with the STT locales.
 */
export interface RiskWord {
  pattern: RegExp;
  verb: string; // canonical English verb shown and accepted for voice approval
}

const w = (verb: string, ...forms: string[]): RiskWord => ({
  verb,
  pattern: new RegExp(`(^|[^\\p{L}])(${forms.join('|')})($|[^\\p{L}])`, 'iu'),
});

export const IRREVERSIBLE_WORDS: RiskWord[] = [
  w('send', 'send', 'send now', 'senden', 'envoyer', 'enviar', 'invia', 'inviare', 'verzenden', 'versturen', '送信', '发送', '傳送', '보내기', '전송'),
  w('post', 'post', 'tweet', 'publish', 'share post', 'veröffentlichen', 'publier', 'publicar', 'pubblica', 'posten', '投稿', '发布', '게시'),
  w('submit', 'submit', 'absenden', 'einreichen', 'soumettre', 'enviar formulario', 'invia modulo', 'indienen', '提出', '提交', '제출'),
  w('reply', 'reply', 'reply all', 'antworten', 'répondre', 'responder', 'rispondi', 'beantwoorden', '返信', '回复', '답장'),
  w('delete', 'delete', 'delete immediately', 'erase', 'löschen', 'supprimer', 'eliminar', 'borrar', 'elimina', 'verwijderen', '削除', '删除', '삭제'),
  w('empty trash', 'empty trash', 'empty bin', 'papierkorb entleeren', 'vider la corbeille', 'vaciar papelera', 'svuota il cestino', '空にする', '清倒废纸篓'),
  w('buy', 'buy', 'buy now', 'purchase', 'place order', 'place your order', 'complete purchase', 'checkout', 'check out', 'kaufen', 'jetzt kaufen', 'bestellen', 'acheter', 'commander', 'comprar', 'acquista', 'kopen', '購入', '购买', '구매'),
  w('pay', 'pay', 'pay now', 'confirm payment', 'bezahlen', 'zahlen', 'payer', 'pagar', 'paga', 'betalen', '支払', '支付', '결제'),
  w('transfer', 'transfer', 'send money', 'überweisen', 'virement', 'transferir', 'bonifico', 'overmaken', '振込', '转账', '송금'),
  w('install', 'install', 'installieren', 'installer', 'instalar', 'installa', 'installeren', 'インストール', '安装', '설치'),
  w('uninstall', 'uninstall', 'deinstallieren', 'désinstaller', 'desinstalar', 'disinstalla'),
  w("don't save", "don't save", 'dont save', 'nicht sichern', 'ne pas enregistrer', 'no guardar', 'non salvare', 'niet bewaren', '保存しない', '不存储'),
  w('discard', 'discard', 'verwerfen', 'abandonner', 'descartar', 'scarta', 'weggooien', '破棄', '放弃'),
  w('replace', 'replace', 'ersetzen', 'remplacer', 'reemplazar', 'sostituisci', 'vervangen', '置き換える', '替换'),
  w('format', 'erase disk', 'format', 'formatieren'),
  w('accept', 'accept and continue', 'i agree', 'agree', 'akzeptieren', 'accepter', 'aceptar', 'accetta'),
  w('unsubscribe', 'unsubscribe', 'cancel subscription', 'abbestellen', 'kündigen', 'se désabonner', 'cancelar suscripción'),
];

export const NOTABLE_WORDS: RiskWord[] = [
  w('move to trash', 'move to trash', 'move to bin', 'in den papierkorb', 'placer dans la corbeille', 'mover a la papelera', 'sposta nel cestino', 'ゴミ箱に入れる', '移到废纸篓'),
  w('remove', 'remove', 'entfernen', 'retirer', 'quitar', 'rimuovi', 'verwijder'),
  w('archive', 'archive', 'archivieren', 'archiver', 'archivar', 'archivia'),
  w('quit', 'quit', 'force quit', 'beenden', 'quitter', 'salir', 'esci'),
  w('log out', 'log out', 'sign out', 'abmelden', 'se déconnecter', 'cerrar sesión', 'esci dall'),
  w('restart', 'restart', 'shut down', 'neustart', 'ausschalten', 'redémarrer', 'éteindre', 'reiniciar', 'apagar'),
  w('lock screen', 'lock screen'),
  w('turn off', 'turn off', 'disable', 'deaktivieren', 'désactiver', 'desactivar', 'disattiva'),
  w('close tab', 'close all', 'close other tabs'),
];

export function matchRiskWord(label: string, words: RiskWord[]): RiskWord | null {
  for (const word of words) if (word.pattern.test(label)) return word;
  return null;
}
