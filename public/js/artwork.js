'use strict';

window.PhuleraArt = (() => {
  function generateHeroArtwork() {
    return `
      <svg viewBox="0 0 1440 720" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="skyGlow" cx="68%" cy="32%" r="65%">
            <stop offset="0%" stop-color="#f5a623" stop-opacity="0.34"/>
            <stop offset="45%" stop-color="#10b981" stop-opacity="0.14"/>
            <stop offset="100%" stop-color="#090b0e" stop-opacity="0.98"/>
          </radialGradient>
          <linearGradient id="groundGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#11161d" stop-opacity="0.7"/>
            <stop offset="100%" stop-color="#090b0e" stop-opacity="1"/>
          </linearGradient>
          <radialGradient id="lanternGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ffd166" stop-opacity="0.95"/>
            <stop offset="40%" stop-color="#f59e0b" stop-opacity="0.38"/>
            <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1440" height="720" fill="#090b0e"/>
        <rect width="1440" height="720" fill="url(#skyGlow)"/>

        <!-- Stars -->
        <g fill="#fef3c7" opacity="0.65">
          <circle cx="140" cy="90" r="1.4"/><circle cx="290" cy="140" r="1.1"/><circle cx="420" cy="70" r="1.8"/>
          <circle cx="560" cy="120" r="1.2"/><circle cx="710" cy="80" r="1.5"/><circle cx="880" cy="60" r="2.0"/>
          <circle cx="1040" cy="110" r="1.3"/><circle cx="1180" cy="85" r="1.7"/><circle cx="1320" cy="150" r="1.2"/>
          <circle cx="220" cy="210" r="1.0"/><circle cx="640" cy="185" r="1.2"/><circle cx="1240" cy="220" r="1.4"/>
        </g>

        <!-- Crescent Moon -->
        <path d="M1190 115 A48 48 0 1 0 1245 170 A38 38 0 1 1 1190 115 Z" fill="#fde68a" opacity="0.75"/>

        <!-- Distant Village Horizon -->
        <path d="M0 530 Q260 470 520 515 T1040 500 T1440 525 L1440 720 L0 720 Z" fill="#0d1218"/>

        <!-- Iconic Phulera Water Tank Silhouette -->
        <g transform="translate(970, 210)" opacity="0.72">
          <rect x="38" y="88" width="8" height="225" fill="#171f29"/>
          <rect x="94" y="88" width="8" height="225" fill="#171f29"/>
          <rect x="66" y="88" width="8" height="225" fill="#131a23"/>
          <line x1="42" y1="150" x2="98" y2="195" stroke="#1e293b" stroke-width="4"/>
          <line x1="98" y1="150" x2="42" y2="195" stroke="#1e293b" stroke-width="4"/>
          <line x1="42" y1="220" x2="98" y2="265" stroke="#1e293b" stroke-width="4"/>
          <line x1="98" y1="220" x2="42" y2="265" stroke="#1e293b" stroke-width="4"/>
          <rect x="16" y="26" width="108" height="66" rx="10" fill="#1b2431"/>
          <rect x="10" y="18" width="120" height="12" rx="4" fill="#253142"/>
          <!-- Warm silhouettes on tank -->
          <circle cx="52" cy="12" r="5" fill="#f5a623" opacity="0.85"/>
          <circle cx="88" cy="12" r="5" fill="#38bdf8" opacity="0.85"/>
        </g>

        <!-- Panchayat Bhavan & Lantern Glow -->
        <g transform="translate(650, 420)" opacity="0.85">
          <rect x="0" y="45" width="210" height="90" rx="4" fill="#141b24"/>
          <polygon points="-12,45 105,8 222,45" fill="#1c2633"/>
          <rect x="78" y="75" width="44" height="60" rx="3" fill="#0b0f14"/>
          <rect x="26" y="72" width="32" height="28" rx="2" fill="#f59e0b" opacity="0.55"/>
          <rect x="142" y="72" width="32" height="28" rx="2" fill="#f59e0b" opacity="0.4"/>
          <circle cx="100" cy="64" r="58" fill="url(#lanternGlow)"/>
          <circle cx="100" cy="64" r="5" fill="#fef08a"/>
        </g>

        <!-- Foreground Rolling Field & Road -->
        <path d="M0 575 Q480 545 960 580 T1440 560 L1440 720 L0 720 Z" fill="url(#groundGrad)"/>
        <path d="M520 720 Q680 615 860 570 L900 570 Q760 625 650 720 Z" fill="#1a222d" opacity="0.65"/>
      </svg>
    `;
  }

  function generateEpisodeArt(episode) {
    const [c1, c2, c3] = episode.palette || ['#f59e0b', '#064e3b', '#090b0e'];
    const uid = `ep-${episode.code}-${Math.random().toString(36).slice(2, 6)}`;

    let motifSvg = '';
    switch (episode.motif) {
      case 'lion-lantern':
        motifSvg = `
          <circle cx="285" cy="115" r="78" fill="${c1}" opacity="0.18"/>
          <path d="M262 150 L285 75 L308 150 Z" fill="none" stroke="${c1}" stroke-width="2.5" opacity="0.8"/>
          <circle cx="285" cy="122" r="14" fill="${c1}" opacity="0.9"/>
          <circle cx="285" cy="122" r="34" fill="${c1}" opacity="0.24"/>
        `;
        break;
      case 'cycle-road':
        motifSvg = `
          <path d="M40 190 Q190 140 360 175" stroke="${c1}" stroke-width="2" fill="none" opacity="0.45"/>
          <circle cx="245" cy="148" r="20" fill="none" stroke="${c1}" stroke-width="3" opacity="0.85"/>
          <circle cx="305" cy="148" r="20" fill="none" stroke="${c1}" stroke-width="3" opacity="0.85"/>
          <path d="M245 148 L272 122 L296 122 L305 148 M272 122 L278 148 L245 148" stroke="#e2e8f0" stroke-width="2.5" fill="none" opacity="0.85"/>
        `;
        break;
      case 'festival-sparks':
        motifSvg = `
          <circle cx="260" cy="95" r="55" fill="${c1}" opacity="0.16"/>
          <circle cx="260" cy="95" r="6" fill="#fde047"/>
          <g stroke="${c1}" stroke-width="2" opacity="0.85">
            <line x1="260" y1="55" x2="260" y2="75"/><line x1="260" y1="115" x2="260" y2="135"/>
            <line x1="220" y1="95" x2="240" y2="95"/><line x1="280" y1="95" x2="300" y2="95"/>
            <line x1="232" y1="67" x2="246" y2="81"/><line x1="274" y1="109" x2="288" y2="123"/>
            <line x1="288" y1="67" x2="274" y2="81"/><line x1="246" y1="109" x2="232" y2="123"/>
          </g>
          <circle cx="320" cy="135" r="4" fill="#38bdf8" opacity="0.8"/>
          <circle cx="205" cy="130" r="3" fill="#f472b6" opacity="0.8"/>
        `;
        break;
      case 'water-tank':
        motifSvg = `
          <rect x="240" y="64" width="76" height="44" rx="6" fill="${c1}" opacity="0.32" stroke="${c1}" stroke-width="2"/>
          <line x1="254" y1="108" x2="254" y2="188" stroke="#cbd5e1" stroke-width="3" opacity="0.65"/>
          <line x1="302" y1="108" x2="302" y2="188" stroke="#cbd5e1" stroke-width="3" opacity="0.65"/>
          <line x1="254" y1="125" x2="302" y2="160" stroke="#cbd5e1" stroke-width="2" opacity="0.4"/>
          <line x1="302" y1="125" x2="254" y2="160" stroke="#cbd5e1" stroke-width="2" opacity="0.4"/>
          <circle cx="268" cy="54" r="4" fill="#fde68a"/>
          <circle cx="288" cy="54" r="4" fill="#38bdf8"/>
        `;
        break;
      case 'night-lantern':
        motifSvg = `
          <circle cx="280" cy="110" r="68" fill="${c1}" opacity="0.22"/>
          <rect x="266" y="88" width="28" height="44" rx="6" fill="none" stroke="${c1}" stroke-width="2.5"/>
          <circle cx="280" cy="112" r="9" fill="#fef08a"/>
          <path d="M266 88 Q280 72 294 88" fill="none" stroke="#e2e8f0" stroke-width="2"/>
        `;
        break;
      case 'gavel-tea':
        motifSvg = `
          <circle cx="280" cy="115" r="65" fill="${c1}" opacity="0.2"/>
          <rect x="255" y="110" width="44" height="38" rx="6" fill="none" stroke="#fef2f2" stroke-width="2.5" opacity="0.85"/>
          <path d="M299 118 C312 118 312 138 299 138" fill="none" stroke="#fef2f2" stroke-width="2.5" opacity="0.85"/>
          <path d="M266 96 Q262 84 270 74 M282 96 Q278 84 286 74" stroke="${c1}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
        `;
        break;
      case 'train-arrival':
        motifSvg = `
          <circle cx="275" cy="108" r="64" fill="${c1}" opacity="0.2"/>
          <rect x="225" y="92" width="110" height="46" rx="10" fill="none" stroke="${c1}" stroke-width="2.5"/>
          <rect x="238" y="103" width="22" height="16" rx="2" fill="#fed7aa" opacity="0.8"/>
          <rect x="268" y="103" width="22" height="16" rx="2" fill="#fed7aa" opacity="0.8"/>
          <rect x="298" y="103" width="22" height="16" rx="2" fill="#fed7aa" opacity="0.8"/>
          <line x1="180" y1="154" x2="365" y2="154" stroke="#94a3b8" stroke-width="2.5" opacity="0.6"/>
        `;
        break;
      default:
        motifSvg = `
          <circle cx="280" cy="105" r="76" fill="${c1}" opacity="0.2"/>
          <path d="M280 56 L290 90 L325 90 L297 111 L307 145 L280 125 L253 145 L263 111 L235 90 L270 90 Z" fill="${c1}" opacity="0.85"/>
          <circle cx="215" cy="72" r="3" fill="#fef08a" opacity="0.8"/>
          <circle cx="340" cy="142" r="2.5" fill="#10b981" opacity="0.9"/>
        `;
    }

    return `
      <svg viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="${uid}-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${c2}"/>
            <stop offset="60%" stop-color="${c3}"/>
            <stop offset="100%" stop-color="#07090c"/>
          </linearGradient>
          <radialGradient id="${uid}-glow" cx="72%" cy="46%" r="55%">
            <stop offset="0%" stop-color="${c1}" stop-opacity="0.42"/>
            <stop offset="100%" stop-color="${c1}" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="400" height="225" fill="url(#${uid}-bg)"/>
        <rect width="400" height="225" fill="url(#${uid}-glow)"/>
        <path d="M0 178 Q120 155 240 175 T400 165 L400 225 L0 225 Z" fill="#07090d" opacity="0.72"/>
        ${motifSvg}
        <text x="24" y="42" fill="${c1}" font-family="JetBrains Mono, monospace" font-size="13" font-weight="700" letter-spacing="2" opacity="0.92">${episode.code}</text>
        <text x="24" y="196" fill="#ffffff" font-family="Syne, sans-serif" font-size="20" font-weight="700" opacity="0.95">${escapeSvg(episode.title)}</text>
      </svg>
    `;
  }

  function escapeSvg(str) {
    return String(str || '').replace(/[<>&"']/g, (ch) => ({
      '<': '&lt;',
      '>': '&gt;',
      '&': '&amp;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  return { generateHeroArtwork, generateEpisodeArt };
})();
