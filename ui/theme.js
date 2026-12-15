// Turns a lation_ui theme ({ version, global = { accent, surface, radius... } }) into the CSS variables of the app.
// Same rules as Lation's own scripts: only global tokens, bad values are dropped, soft colours are worked out when missing.
(() => {
    const DEFAULTS = {
        accent: '#3B82F6', accentSoft: '#60A5FA',
        surface: '#1E1F24', surfaceBand: '#18191E', surfaceHover: '#252630', surfaceElevated: '#2A2B31', surfaceDeep: '#16171B',
        line: '#2A2B31', lineStrong: '#3A3B41', lineHover: '#4A4B51',
        content: '#E4E4E7', contentSecondary: '#A1A1AA', contentMuted: '#91919A', contentIcon: '#9CA3AF', contentHeading: '#FFFFFF',
        success: '#10B981', successSoft: '#34D399', error: '#EF4444', errorSoft: '#F87171', warning: '#F59E0B', warningSoft: '#FBBF24',
    };
    // surfaces and text for a light phone while the theme is dark
    const LIGHT = {
        surface: '#FFFFFF', surfaceBand: '#F7F7F9', surfaceHover: '#F0F1F4', surfaceElevated: '#E9EAEE', surfaceDeep: '#F1F2F5',
        line: '#E0E1E6', lineStrong: '#C9CBD2', lineHover: '#B4B6BF',
        content: '#27272A', contentSecondary: '#4B4B54', contentMuted: '#63636E', contentIcon: '#5B6270', contentHeading: '#09090B',
    };
    const SURFACES = Object.keys(LIGHT);
    const PAIRS = [['accent', 'accentSoft'], ['success', 'successSoft'], ['error', 'errorSoft'], ['warning', 'warningSoft']];
    const SHADOWS = {
        none: 'none',
        soft: '0 1px 2px rgb(0 0 0 / .16), 0 6px 18px rgb(0 0 0 / .16)',
        strong: '0 2px 4px rgb(0 0 0 / .3), 0 12px 32px rgb(0 0 0 / .4)',
    };
    const LIGHT_SHADOWS = {
        none: 'none',
        soft: '0 1px 2px rgb(0 0 0 / .05), 0 6px 18px rgb(0 0 0 / .05)',
        strong: '0 2px 4px rgb(0 0 0 / .08), 0 10px 28px rgb(0 0 0 / .12)',
    };
    // the fonts of the theme editor that lation_ui loads from Google Fonts; Inter is the default
    const FONTS = ['Inter', 'JetBrains Mono', 'Roboto', 'Rubik', 'Poppins', 'Nunito Sans', 'Barlow', 'Manrope', 'Sora', 'Outfit', 'Space Grotesk', 'IBM Plex Sans',
        'Titillium Web', 'Saira', 'Exo 2', 'Chakra Petch', 'Oxanium', 'Orbitron', 'Fira Code', 'Space Mono'];

    const isHex = (v) => typeof v === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v);
    const rgb = (hex) => {
        let h = hex.slice(1);
        if (h.length === 3) h = [...h].map((c) => c + c).join('');
        const n = parseInt(h, 16);
        return [n >> 16 & 255, n >> 8 & 255, n & 255];
    };
    const lum = (c) => {
        const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const kebab = (k) => '--' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

    let last = { theme: null, fallback: null, followPhone: true };

    function clean(theme) {
        const g = theme && typeof theme === 'object' && theme.global && typeof theme.global === 'object' ? theme.global : {};
        const out = {};
        for (const k of Object.keys(DEFAULTS)) if (isHex(g[k])) out[k] = g[k];
        if (Number.isFinite(g.radius)) out.radius = clamp(g.radius, 0, 24);
        if (Number.isFinite(g.borderWidth)) out.borderWidth = clamp(Math.round(g.borderWidth), 0, 3);
        if (Number.isFinite(g.opacity)) out.opacity = clamp(g.opacity, 0.3, 1);
        if (typeof g.fontFamily === 'string' && /^[\w\s,'"-]{1,80}$/.test(g.fontFamily)) out.fontFamily = g.fontFamily;
        if (SHADOWS[g.shadow]) out.shadow = g.shadow;
        out.reducedMotion = g.reducedMotion === true;
        return out;
    }

    function loadFont(family) {
        const name = (family.split(',')[0] || '').trim().replace(/^['"]+|['"]+$/g, '').toLowerCase();
        const font = FONTS.find((f) => f.toLowerCase() === name);
        if (!font || document.querySelector(`link[data-font="${font}"]`)) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.dataset.font = font;
        link.href = `https://fonts.googleapis.com/css2?family=${font.replace(/ /g, '+')}:wght@400;500;600;700&display=swap`;
        document.head.appendChild(link);
    }

    function apply() {
        const t = clean(last.theme || (last.fallback ? { global: last.fallback } : null));
        const c = {};
        for (const k of Object.keys(DEFAULTS)) c[k] = rgb(t[k] || DEFAULTS[k]);

        let light = lum(c.surface) > 0.4;
        let turned = false; // the phone asks for the other mode than the theme has
        const phone = window.Phone.mode();
        if (last.followPhone && phone && (phone === 'light') !== light) {
            turned = true;
            light = phone === 'light';
            for (const k of SURFACES) {
                // a hint of the theme's own colour stays in the new surfaces
                const base = rgb(light ? LIGHT[k] : DEFAULTS[k]);
                c[k] = k.startsWith('content') ? base : mix(base, c.accent, light ? 0.025 : 0.02);
            }
        }
        for (const [solid, soft] of PAIRS) {
            if (turned || (t[solid] && !t[soft]) || (light && !t[soft])) c[soft] = mix(c[solid], light ? [0, 0, 0] : [255, 255, 255], 0.3);
            // soft colours carry text, so they must be readable on the page
            for (let i = 0; i < 6 && contrast(c[soft], c.surface) < 4.5; i++) c[soft] = mix(c[soft], light ? [0, 0, 0] : [255, 255, 255], 0.15);
        }
        const root = document.documentElement.style;
        for (const k of Object.keys(c)) root.setProperty(kebab(k), c[k].join(' '));
        root.setProperty('--accent-content', contrast(c.accent, [255, 255, 255]) >= 3 ? '255 255 255' : '0 0 0');
        root.setProperty('--error-content', contrast(c.error, [255, 255, 255]) >= 3 ? '255 255 255' : '0 0 0');
        root.setProperty('--radius', `${(t.radius ?? 10) / 16}rem`);
        root.setProperty('--border', `${t.borderWidth ?? 1}px`);
        root.setProperty('--opacity', t.opacity ?? 1);
        root.setProperty('--shadow', (light ? LIGHT_SHADOWS : SHADOWS)[t.shadow || 'soft']);
        root.setProperty('--font', `${t.fontFamily || "'Inter'"}, 'Segoe UI', system-ui, sans-serif`);
        root.setProperty('color-scheme', light ? 'light' : 'dark');
        document.documentElement.classList.toggle('reduced', t.reducedMotion);
        loadFont(t.fontFamily || 'Inter');
    }

    window.Theme = {
        set(payload) {
            last = { theme: payload?.theme || null, fallback: payload?.fallback || null, followPhone: payload?.followPhone !== false };
            apply();
        },
        apply,
    };

    // phone switched light/dark mode
    window.Phone.onMode(apply);
    apply();
})();
