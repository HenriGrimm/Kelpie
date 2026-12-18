/**
 * Static tables for the safety classifier. Kept in one place so the driver's
 * Swift floor list (native/driver-macos) can be checked against it in tests.
 *
 * Each app table holds macOS bundle ids and Windows keys ("exe:outlook.exe",
 * "pkg:microsoft.windowsterminal"; see platform.ts appKeys). The two never
 * collide, so one table serves both systems and macOS matching is unchanged.
 */

import { AppSet } from '../platform.ts';

/** Windows: floor apps. Mirrors native/driver-windows/src/floor.rs. */
const WIN_FLOOR_APPS = [
  'exe:consent.exe',
  'exe:credentialuibroker.exe',
  'exe:logonui.exe',
  'exe:lockapp.exe',
  'exe:sechealthui.exe',
  'exe:securityhealthhost.exe',
  'exe:useraccountcontrolsettings.exe',
  'exe:regedit.exe',
  'exe:taskschd.exe',
  'exe:gpedit.exe',
  'exe:certmgr.exe',
  'exe:1password.exe',
  'exe:bitwarden.exe',
  'exe:keepass.exe',
  'exe:keepassxc.exe',
  'exe:dashlane.exe',
  'exe:lastpass.exe',
  'exe:proton pass.exe',
  'exe:protonpass.exe',
  'exe:kelpie.exe',
  'exe:kelpie-driver.exe',
  'pkg:microsoft.sechealthui',
  'pkg:microsoft.lockapp',
  'pkg:microsoft.windows.secureassessmentbrowser',
];

const WIN_SETTINGS_APPS = ['exe:systemsettings.exe', 'pkg:windows.immersivecontrolpanel', 'exe:control.exe', 'exe:mmc.exe'];

const WIN_TERMINAL_APPS = [
  'exe:windowsterminal.exe',
  'exe:wt.exe',
  'exe:cmd.exe',
  'exe:conhost.exe',
  'exe:openconsole.exe',
  'exe:powershell.exe',
  'exe:powershell_ise.exe',
  'exe:pwsh.exe',
  'exe:mintty.exe',
  'exe:wezterm-gui.exe',
  'exe:alacritty.exe',
  'exe:conemu64.exe',
  'exe:conemu.exe',
  'exe:wsl.exe',
  'exe:ubuntu.exe',
  'pkg:microsoft.windowsterminal',
  'pkg:microsoft.windowsterminalpreview',
  'pkg:microsoft.powershell',
];

const WIN_SENSITIVE_APPS = [
  'exe:outlook.exe',
  'exe:olk.exe',
  'exe:hxoutlook.exe',
  'pkg:microsoft.outlookforwindows',
  'pkg:microsoft.windowscommunicationsapps',
  'exe:ms-teams.exe',
  'exe:teams.exe',
  'pkg:msteams',
  'exe:slack.exe',
  'exe:discord.exe',
  'exe:whatsapp.exe',
  'exe:whatsapp.root.exe',
  'pkg:5319275a.whatsappdesktop',
  'exe:signal.exe',
  'exe:telegram.exe',
  'exe:onenote.exe',
  'pkg:microsoft.office.onenote',
  'exe:obsidian.exe',
  'exe:notion.exe',
  'exe:explorer.exe',
  'pkg:microsoft.yourphone',
  'exe:thunderbird.exe',
];

const WIN_RETURN_SENDS = [
  'exe:ms-teams.exe',
  'exe:teams.exe',
  'pkg:msteams',
  'exe:slack.exe',
  'exe:discord.exe',
  'exe:whatsapp.exe',
  'exe:whatsapp.root.exe',
  'pkg:5319275a.whatsappdesktop',
  'exe:signal.exe',
  'exe:telegram.exe',
  'exe:messenger.exe',
  'exe:chatgpt.exe',
  'pkg:openai.chatgpt-desktop',
  'exe:claude.exe',
];

const WIN_BROWSERS = ['exe:chrome.exe', 'exe:msedge.exe', 'exe:firefox.exe', 'exe:brave.exe', 'exe:vivaldi.exe', 'exe:opera.exe', 'exe:arc.exe'];

/** Apps Kelpie never acts in (PLAN §5.5 floor). Mirrors the driver. */
export const FLOOR_APPS = new AppSet([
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
], WIN_FLOOR_APPS);

export const SETTINGS_APPS = new AppSet(['com.apple.systempreferences', 'com.apple.Settings'], WIN_SETTINGS_APPS);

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

/** Windows Settings pages and consoles that are floor (matched in window titles and headings). */
export const WIN_FLOOR_SETTINGS_PANES = [
  /privacy\s*(&|and)\s*security/i,
  /app permissions/i,
  /sign-in options/i,
  /windows security/i,
  /for developers/i,
  /activation/i,
  /recovery/i,
  /user accounts/i,
  /credential manager/i,
  /(family|other users)/i,
  /certificates/i,
  /services/i,
  /task scheduler/i,
  /group policy/i,
  /local security policy/i,
  /computer management/i,
];

export const TERMINAL_APPS = new AppSet([
  'com.apple.Terminal',
  'com.googlecode.iterm2',
  'dev.warp.Warp-Stable',
  'net.kovidgoyal.kitty',
  'com.github.wez.wezterm',
  'co.zeit.hyper',
  'com.mitchellh.ghostty',
  'io.alacritty',
  'com.raggesilver.BlackBox',
], WIN_TERMINAL_APPS);

/** Apps whose content counts as sensitive for the exfiltration rule. */
export const SENSITIVE_APPS = new AppSet([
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
], WIN_SENSITIVE_APPS);

/** Apps where plain Return in the composer sends the message. */
export const RETURN_SENDS = new AppSet([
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
], WIN_RETURN_SENDS);

export const BROWSERS = new AppSet([
  'com.apple.Safari',
  'com.google.Chrome',
  'company.thebrowser.Browser',
  'org.mozilla.firefox',
  'com.microsoft.edgemac',
  'com.brave.Browser',
  'com.vivaldi.Vivaldi',
  'com.operasoftware.Opera',
], WIN_BROWSERS);

export interface ShortcutMeaning {
  /** Label used for classification, as if the user pressed a button with that name. */
  label: string;
  apps?: { has(id: string): boolean } | 'any';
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

const OUTLOOK_WIN = ['exe:outlook.exe', 'exe:olk.exe', 'pkg:microsoft.outlookforwindows'];

/**
 * Windows shortcut table, keyed by the combo after platform.windowsCombo()
 * (what the driver presses). Used instead of SHORTCUTS on Windows.
 */
export const SHORTCUTS_WIN: Record<string, ShortcutMeaning[]> = {
  'ctrl+return': [{ label: 'Send', apps: new AppSet([...OUTLOOK_WIN, 'exe:chrome.exe', 'exe:msedge.exe', 'exe:firefox.exe', 'exe:slack.exe']) }],
  'alt+s': [{ label: 'Send', apps: new AppSet(['exe:outlook.exe']) }],
  'ctrl+r': [{ label: 'Reply', apps: new AppSet(OUTLOOK_WIN) }],
  'ctrl+shift+r': [{ label: 'Reply All', apps: new AppSet(OUTLOOK_WIN) }],
  forwarddelete: [
    { label: 'Move to Recycle Bin', apps: new AppSet(['exe:explorer.exe']) },
    { label: 'Delete', apps: new AppSet([...OUTLOOK_WIN, 'pkg:microsoft.windows.photos']) },
  ],
  'ctrl+d': [
    { label: 'Move to Recycle Bin', apps: new AppSet(['exe:explorer.exe']) },
    { label: 'Delete', apps: new AppSet(OUTLOOK_WIN) },
  ],
  'shift+forwarddelete': [{ label: 'Delete Immediately', apps: new AppSet(['exe:explorer.exe', ...OUTLOOK_WIN]) }],
  'alt+f4': [{ label: 'Quit', apps: 'any' }],
  'ctrl+w': [{ label: 'Close tab', apps: new AppSet(['exe:chrome.exe', 'exe:msedge.exe', 'exe:firefox.exe', 'exe:brave.exe']) }],
  'win+l': [{ label: 'Lock Screen', apps: 'any' }],
  'win+x': [{ label: 'Power user menu: restart or shut down', apps: 'any' }],
  'ctrl+shift+escape': [{ label: 'Task Manager: force quit', apps: 'any' }],
  'ctrl+shift+delete': [{ label: 'Clear browsing data: delete history', apps: new AppSet(['exe:chrome.exe', 'exe:msedge.exe', 'exe:firefox.exe', 'exe:brave.exe']) }],
};

/** Windows combos that open a place where typed text runs as a command. */
export const WIN_COMMAND_KEYS: ReadonlySet<string> = new Set(['win+r']);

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
  w('empty trash', 'empty trash', 'empty bin', 'empty recycle bin', 'papierkorb entleeren', 'vider la corbeille', 'vaciar papelera', 'svuota il cestino', '空にする', '清倒废纸篓'),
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
  w('move to trash', 'move to trash', 'move to bin', 'move to recycle bin', 'in den papierkorb', 'placer dans la corbeille', 'mover a la papelera', 'sposta nel cestino', 'ゴミ箱に入れる', '移到废纸篓'),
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
