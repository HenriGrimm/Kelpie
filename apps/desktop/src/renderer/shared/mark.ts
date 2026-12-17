/**
 * Kelpie's mark: a front-facing working dog's head, two tall alert ears and a
 * narrow muzzle. Eyes and nose are cut out so it reads at 16 px and as a
 * template image. Parts are separate groups so the HUD can animate them
 * (ears perk while listening, the head tilts while thinking).
 */

let seq = 0;

export const EAR_LEFT = 'M7.1 13.2 L5.6 3.9 C5.45 2.95 6.5 2.35 7.25 2.95 L14.6 9.7 Z';
export const EAR_RIGHT = 'M24.9 13.2 L26.4 3.9 C26.55 2.95 25.5 2.35 24.75 2.95 L17.4 9.7 Z';
export const HEAD = 'M6.3 12.9 C9.4 9.2 22.6 9.2 25.7 12.9 C26.4 17.3 22.6 21.6 18.6 26.5 C17.3 28.1 14.7 28.1 13.4 26.5 C9.4 21.6 5.6 17.3 6.3 12.9 Z';

export function markSvg(className = 'mark-svg'): string {
  seq += 1;
  const id = `km${seq}`;
  return `<svg class="${className}" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
  <defs>
    <mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
      <rect width="32" height="32" fill="#fff"/>
      <ellipse class="eye eye-l" cx="12.3" cy="16.4" rx="1.55" ry="1.75" fill="#000"/>
      <ellipse class="eye eye-r" cx="19.7" cy="16.4" rx="1.55" ry="1.75" fill="#000"/>
      <path d="M14.4 22.6 C14.4 21.7 17.6 21.7 17.6 22.6 C17.6 23.5 16.6 24.4 16 24.4 C15.4 24.4 14.4 23.5 14.4 22.6 Z" fill="#000"/>
    </mask>
  </defs>
  <g class="head" mask="url(#${id})">
    <path class="ear ear-l" d="${EAR_LEFT}"/>
    <path class="ear ear-r" d="${EAR_RIGHT}"/>
    <path class="face" d="${HEAD}"/>
  </g>
</svg>`;
}

export const CHECK_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle class="ring" cx="16" cy="16" r="13"/><path class="tick" d="M10 16.6 L14.2 20.6 L22.2 11.8"/></svg>`;
export const CROSS_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle class="ring" cx="16" cy="16" r="13"/><path class="tick" d="M11.5 11.5 L20.5 20.5 M20.5 11.5 L11.5 20.5"/></svg>`;
export const ALERT_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle class="ring" cx="16" cy="16" r="13"/><path class="tick" d="M16 9.5 V17.5"/><circle cx="16" cy="22" r="1.4" class="dot"/></svg>`;
export const PAUSE_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle class="ring" cx="16" cy="16" r="13"/><path class="tick" d="M13 11 V21 M19 11 V21"/></svg>`;
