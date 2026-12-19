"""Trusted renderer: a validated site document in, one deterministic static HTML file out.

Only this module writes markup. Document text is escaped once here; theme and art values are
looked up in fixed tables, so nothing a user or a model wrote can become CSS, a URL or an element.
"""

from __future__ import annotations

import base64
import hashlib
from html import escape
from math import ceil

from .document import SYMBOLS, money, photo_slots
from .photos import data_uri

RENDERER_VERSION = "drift-static-4"
# Motion in the stylesheet below is decoration only and is all inside a no-preference media query: a .55s entrance for the
# hero (a marketing page read once, so longer than interface motion), a slow strip, and a scroll reveal where the browser
# supports it. The hero only slides and never fades, so the first screen is readable even where animation frames do not
# run (a background tab, a thumbnail). The reveal that does fade is tied to scroll position, and print turns it all off.
MAX_ARTIFACT_BYTES = 256 * 1024

# bg, surface, text, muted, accent, on-accent, border. Contrast is asserted in tests.
PALETTES: dict[str, tuple[str, ...]] = {
    "midnight": ("#0b1026", "#141a3a", "#f2f4ff", "#b4bbdc", "#8fb4ff", "#0b1026", "#2a3160"),
    "cobalt":   ("#f4f7ff", "#ffffff", "#0f1d4a", "#45507a", "#1d3fbf", "#ffffff", "#cdd6f5"),
    "paper":    ("#fbfaf6", "#ffffff", "#1d1b16", "#5c574c", "#1f5c4a", "#ffffff", "#e2ddd0"),
    "sand":     ("#f3eadb", "#fbf5ea", "#2c2418", "#5f5240", "#8a4b12", "#ffffff", "#dccdb2"),
    "plum":     ("#24122b", "#32193b", "#fbf1ff", "#d3b9dc", "#f0a8ff", "#24122b", "#4b2a57"),
    "coral":    ("#fff4f0", "#ffffff", "#3a1610", "#6e423a", "#b3361c", "#ffffff", "#f4d3c9"),
    "slate":    ("#eef1f4", "#ffffff", "#17212b", "#4a5866", "#2b4a66", "#ffffff", "#d3dae1"),
    "forest":   ("#0f1f17", "#16291f", "#eef7ee", "#b3c8b6", "#9fe0a8", "#0f1f17", "#2a4435"),
    "butter":   ("#fff8dc", "#fffdf3", "#2a2205", "#5f5630", "#7a5200", "#ffffff", "#eadfa8"),
    "rose":     ("#fff1f4", "#ffffff", "#3b0f1f", "#70404f", "#a31547", "#ffffff", "#f3ccd7"),
    "ink":      ("#ffffff", "#f6f6f4", "#111111", "#505050", "#111111", "#ffffff", "#d9d9d4"),
    "ocean":    ("#eefafa", "#ffffff", "#0b2b33", "#3f5c63", "#0b6b78", "#ffffff", "#c5e4e6"),
    "ember":    ("#1c1210", "#2a1b17", "#fff3ec", "#dcbfb2", "#ffb38a", "#1c1210", "#4a2f27"),
}


def _mix(a: str, b: str, share: float) -> str:
    """`share` of colour b blended into colour a."""
    return "#" + "".join(f"{round(int(a[i:i + 2], 16) * (1 - share) + int(b[i:i + 2], 16) * share):02x}" for i in (1, 3, 5))


def tones(name: str) -> tuple[str, str, str]:
    """Three tones worked out from a palette: the band behind every other section, the panel behind artwork, and the
    filled shapes inside the artwork."""
    bg, _, text, _, accent, _, _ = PALETTES[name]
    return _mix(bg, text, 0.045), _mix(bg, accent, 0.14), _mix(bg, accent, 0.38)


FONTS = {
    "serif": "'Iowan Old Style','Palatino Linotype',Palatino,Georgia,'Times New Roman',serif",
    "sans": "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
    "mono": "ui-monospace,'SF Mono',Menlo,Consolas,monospace",
}
DENSITY = {"compact": ("3rem", "1rem"), "regular": ("5rem", "1.5rem"), "airy": ("7.5rem", "2rem")}
CORNERS = {"square": ("0", "0"), "soft": ("12px", "12px"), "round": ("26px", "999px")}   # panels, buttons

# Decorative artwork. Fixed shapes, coloured by CSS only: "f" is the soft fill, "s" is solid accent, the rest are lines.
ART: dict[str, str] = {
    "geometry": '<circle class="f" cx="150" cy="80" r="58"/><rect x="28" y="38" width="96" height="96" rx="8"/><path d="M46 182 L112 128 L178 182 Z"/><circle class="s" cx="182" cy="150" r="13"/>',
    "sunrise": '<path class="f" d="M48 150 A72 72 0 0 1 192 150 Z"/><path d="M48 150 A72 72 0 0 1 192 150"/><path d="M16 150 H224"/><path d="M52 176 H188"/><path d="M88 198 H152"/><path d="M120 54 V26"/><path d="M62 78 L42 58"/><path d="M178 78 L198 58"/>',
    "wheel": '<circle class="f" cx="120" cy="105" r="84"/><circle cx="120" cy="105" r="84"/><circle cx="120" cy="105" r="62"/><path d="M120 21 V189"/><path d="M36 105 H204"/><path d="M61 46 L179 164"/><path d="M179 46 L61 164"/><circle class="s" cx="120" cy="105" r="13"/>',
    "arch": '<path class="f" d="M84 184 V104 A36 36 0 0 1 156 104 V184 Z"/><path d="M44 184 V100 A76 76 0 0 1 196 100 V184"/><path d="M84 184 V104 A36 36 0 0 1 156 104 V184"/><path d="M22 184 H218"/><circle class="s" cx="120" cy="52" r="7"/>',
    "petals": '<ellipse class="f" cx="120" cy="54" rx="26" ry="46"/><ellipse class="f" cx="120" cy="156" rx="26" ry="46"/><ellipse class="f" cx="69" cy="105" rx="46" ry="26"/><ellipse class="f" cx="171" cy="105" rx="46" ry="26"/><ellipse cx="120" cy="54" rx="26" ry="46"/><ellipse cx="120" cy="156" rx="26" ry="46"/><ellipse cx="69" cy="105" rx="46" ry="26"/><ellipse cx="171" cy="105" rx="46" ry="26"/><circle class="s" cx="120" cy="105" r="16"/>',
    "studio": '<rect class="f" x="26" y="34" width="188" height="140" rx="10"/><rect x="26" y="34" width="188" height="140" rx="10"/><path d="M26 144 L88 92 L128 126 L160 100 L214 144"/><circle class="s" cx="172" cy="68" r="13"/><path d="M96 196 H144"/>',
    "leaf": '<path class="f" d="M120 150 C72 150 44 116 44 72 C92 72 120 104 120 150 Z"/><path class="f" d="M120 118 C120 78 148 46 196 46 C196 90 168 118 120 118 Z"/><path d="M120 150 C72 150 44 116 44 72 C92 72 120 104 120 150 Z"/><path d="M120 118 C120 78 148 46 196 46 C196 90 168 118 120 118 Z"/><path d="M120 196 V104"/><path d="M120 150 L78 106"/><path d="M120 118 L162 80"/><path class="s" d="M92 196 H148 V188 H92 Z"/>',
    "cup": '<path class="f" d="M62 88 H170 V124 A54 54 0 0 1 62 124 Z"/><path d="M62 88 H170 V124 A54 54 0 0 1 62 124 Z"/><path d="M170 100 A24 24 0 0 1 170 148"/><path d="M40 190 H200"/><path d="M96 66 C86 52 106 44 96 28"/><path d="M134 66 C124 52 144 44 134 28"/><circle class="s" cx="116" cy="124" r="9"/>',
    "wave": '<circle class="f" cx="170" cy="62" r="36"/><circle cx="170" cy="62" r="36"/><path d="M16 112 C46 86 76 138 106 112 S166 86 224 112"/><path d="M16 146 C46 120 76 172 106 146 S166 120 224 146"/><path d="M16 180 C46 154 76 206 106 180 S166 154 224 180"/><circle class="s" cx="58" cy="60" r="8"/>',
    "peak": '<path class="f" d="M18 184 L92 62 L132 124 L160 90 L222 184 Z"/><path d="M18 184 L92 62 L132 124 L160 90 L222 184 Z"/><path d="M74 92 L92 110 L108 88"/><circle class="s" cx="184" cy="46" r="14"/><path d="M40 204 H200"/>',
    "spark": '<path class="f" d="M112 24 C119 82 138 101 196 108 C138 115 119 134 112 192 C105 134 86 115 28 108 C86 101 105 82 112 24 Z"/><path d="M112 24 C119 82 138 101 196 108 C138 115 119 134 112 192 C105 134 86 115 28 108 C86 101 105 82 112 24 Z"/><path class="s" d="M190 30 C192 46 198 52 214 54 C198 56 192 62 190 78 C188 62 182 56 166 54 C182 52 188 46 190 30 Z"/><path d="M196 152 V180"/><path d="M182 166 H210"/>',
    "book": '<path class="f" d="M120 62 C94 44 60 44 30 56 V170 C60 158 94 158 120 176 Z"/><path d="M120 62 C94 44 60 44 30 56 V170 C60 158 94 158 120 176 Z"/><path d="M120 62 C146 44 180 44 210 56 V170 C180 158 146 158 120 176 Z"/><path d="M120 62 V176"/><path d="M140 86 C156 78 174 76 192 80"/><path d="M140 110 C156 102 174 100 192 104"/><path class="s" d="M150 44 H166 V74 L158 66 L150 74 Z"/>',
}

CSS = """*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--bg);color:var(--text);font:1.0625rem/1.65 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;overflow-wrap:anywhere}
h1,h2,h3{font-family:var(--display);line-height:1.1;margin:0 0 .55em;text-wrap:balance}
h1{font-size:clamp(2.3rem,6.4vw,4.2rem);letter-spacing:-.025em}
h2{font-size:clamp(1.6rem,3.6vw,2.5rem);letter-spacing:-.02em}
h3{font-size:1.2rem;line-height:1.3}
p{margin:0 0 1em}p:last-child{margin-bottom:0}
a{color:var(--accent)}a:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:4px}
.skip{position:absolute;left:-999px;top:0;background:var(--surface);color:var(--text);padding:.6rem 1rem;z-index:2}
.skip:focus{left:.5rem;top:.5rem}
.wrap{max-width:70rem;margin:0 auto;padding:0 1.5rem}
header .wrap{display:flex;flex-wrap:wrap;gap:.5rem 2rem;align-items:center;justify-content:space-between;padding-top:1.25rem;padding-bottom:1.25rem}
.brand{font-family:var(--display);font-weight:700;font-size:1.2rem;margin:0;letter-spacing:-.01em}
nav ul{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;list-style:none;margin:0;padding:0}
nav a{color:var(--text);text-decoration:none;font-size:.95rem;padding:.35rem 0;display:inline-block;border-bottom:2px solid transparent}
nav a:hover{border-bottom-color:var(--accent)}
section{padding:var(--gap) 0;scroll-margin-top:5rem}
main>section:nth-of-type(even){background:var(--band)}
.btn{display:inline-block;background:var(--accent);color:var(--on-accent);text-decoration:none;font-weight:650;padding:.9rem 1.5rem;border-radius:var(--pill);margin-top:.75rem;border:2px solid var(--accent)}
.btn:hover{background:transparent;color:var(--accent)}
.btn::after{content:"\\2192";display:inline-block;margin-left:.6em}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.art{width:100%;height:auto;display:block;fill:none;stroke:var(--accent);stroke-width:3.5;stroke-linecap:round;stroke-linejoin:round}
.art .f{fill:var(--fill);stroke:none}.art .s{fill:var(--accent);stroke:none}
.panel{background:var(--tint);border-radius:var(--radius);padding:clamp(1.5rem,5vw,3rem)}
.shot{border-radius:var(--radius);overflow:hidden;background:var(--tint);aspect-ratio:4/3}
.shot img{display:block;width:100%;height:100%;object-fit:cover}
.lede{font-size:1.25rem;line-height:1.55;max-width:38rem;color:var(--muted)}
.s-hero{padding:calc(var(--gap)*.9) 0 var(--gap)}
.s-hero.l-split{background:radial-gradient(ellipse 60% 95% at 92% 0%,var(--tint),transparent 68%)}
.s-hero.l-centered{background:radial-gradient(ellipse 55% 70% at 50% 0%,var(--tint),transparent 70%)}
.l-split .wrap{display:grid;gap:2.5rem;align-items:center}
.l-split .panel{box-shadow:.9rem .9rem 0 var(--border)}
.l-split .art{max-width:24rem;margin:0 auto}
.l-split .shot{aspect-ratio:4/5;max-height:34rem;width:100%;box-shadow:.9rem .9rem 0 var(--border)}
@media (min-width:52rem){.l-split .wrap{grid-template-columns:1.15fr .85fr;gap:4rem}}
.l-centered{text-align:center}.l-centered .wrap{max-width:52rem}
.l-centered .lede{margin-left:auto;margin-right:auto}
.l-centered .panel{width:9.5rem;height:9.5rem;border-radius:50%;padding:1.6rem;margin:0 auto 2rem;display:grid;place-items:center}
.l-centered .shot{aspect-ratio:16/9;max-width:56rem;margin:2.75rem auto 0}
.l-editorial h1{font-size:clamp(2.8rem,10vw,6.6rem);line-height:.98;letter-spacing:-.04em;padding-top:1.5rem;border-top:3px solid var(--text);margin-bottom:.5em}
.l-editorial .wrap{display:grid;gap:2rem;align-items:end}
.l-editorial .panel{max-width:15rem;padding:1.5rem}
.l-editorial .shot{aspect-ratio:1}
@media (min-width:52rem){.l-editorial .wrap{grid-template-columns:1fr 15rem}.l-editorial h1{grid-column:1/-1;margin-bottom:0}.l-editorial.has-shot .wrap{grid-template-columns:1fr 23rem}}
.prose{max-width:42rem}
@media (min-width:52rem){.l-wide .wrap{display:grid;grid-template-columns:1fr 1.6fr;gap:4rem;align-items:start}}
.l-narrow .wrap{max-width:46rem}
.l-columns .prose{max-width:none}
@media (min-width:52rem){.l-columns .prose{columns:2;column-gap:3.5rem}.l-columns p{break-inside:avoid}}
.duo{display:grid;gap:2rem;align-items:center}
.s-text.has-shot .wrap{display:block;max-width:70rem}.s-text.has-shot .prose{columns:auto;max-width:42rem}
@media (min-width:52rem){.duo{grid-template-columns:1fr 1fr;gap:4rem}.l-narrow .duo .shot{order:-1}}
.grid{display:grid;gap:var(--pad);margin:1.75rem 0 0;padding:0;list-style:none}
@media (min-width:40rem){.l-cards .grid,.s-gallery .grid{grid-template-columns:repeat(auto-fit,minmax(15.5rem,1fr))}}
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:calc(var(--pad) + .25rem)}
.l-cards .card{border-top:4px solid var(--accent)}
.card p{color:var(--muted)}
.l-rows .grid{gap:0;border-top:1px solid var(--border)}
.l-rows .card{background:none;border-width:0 0 1px;border-radius:0;padding:var(--pad) 0}
@media (min-width:46rem){.l-rows .card{display:grid;grid-template-columns:1fr 1.8fr;gap:2.5rem}.l-rows h3{margin:0}}
.l-steps .grid{counter-reset:step}
@media (min-width:46rem){.l-steps .grid{grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))}}
.l-steps .card{counter-increment:step;background:none;border-width:2px 0 0;border-color:var(--accent);border-radius:0;padding:1.1rem 0 0}
.l-steps .card::before{content:counter(step,decimal-leading-zero);display:block;font-family:var(--display);font-size:2.6rem;line-height:1;color:var(--accent);margin-bottom:.6rem;letter-spacing:-.03em}
.s-faq .wrap{max-width:52rem}
.s-faq .grid{gap:0;border-top:1px solid var(--border)}
.s-faq .card{background:none;border-width:0 0 1px;border-radius:0;padding:0}
summary{cursor:pointer;padding:1.15rem 2.5rem 1.15rem 0;position:relative;list-style:none}
summary::-webkit-details-marker{display:none}
summary::after{content:"+";position:absolute;right:.25rem;top:1rem;font-size:1.5rem;line-height:1;color:var(--accent)}
details[open] summary::after{content:"\\2212"}
summary h3{margin:0;display:inline}
details>div{padding:0 2.5rem 1.25rem 0}
figure{margin:0}figure .panel{padding:1.75rem}
figcaption{margin-top:.85rem;color:var(--muted);font-size:.95rem}
.s-gallery .card{background:none;border:0;padding:0}
.s-contact .wrap{max-width:52rem}
.s-contact .prose{background:var(--surface);border:1px solid var(--border);border-left:5px solid var(--accent);border-radius:var(--radius);padding:calc(var(--pad) + .5rem);max-width:none;margin-top:1.5rem}
main>section.s-cta{background:var(--accent);color:var(--on-accent);text-align:center}
.s-cta .prose{max-width:38rem;margin:0 auto;font-size:1.15rem}
.s-cta .btn{background:var(--on-accent);color:var(--accent);border-color:var(--on-accent)}
.s-cta .btn:hover{background:transparent;color:var(--on-accent)}
.s-cta a:focus-visible{outline-color:var(--on-accent)}
footer{border-top:1px solid var(--border);padding:2.5rem 0;color:var(--muted);font-size:.92rem}
footer .wrap{display:flex;flex-wrap:wrap;gap:.75rem 2rem;justify-content:space-between;align-items:baseline}
footer .brand{color:var(--text);font-size:1.05rem}
footer .tag{max-width:26rem;margin-top:.5rem}
footer ul{display:flex;flex-wrap:wrap;gap:.35rem 1.5rem;list-style:none;margin:0;padding:0}
footer a{color:var(--muted)}footer a:hover{color:var(--accent)}
.d-sans header,.d-mono header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--border)}
@supports (backdrop-filter:blur(1px)){.d-sans header,.d-mono header{background:color-mix(in srgb,var(--bg) 84%,transparent);backdrop-filter:saturate(1.5) blur(14px)}}
.s-menu .grid{gap:0 4rem;border-top:1px solid var(--border)}
@media (min-width:52rem){.s-menu .many{grid-template-columns:1fr 1fr}}
.dish{display:grid;grid-template-columns:1fr auto;gap:.15rem 1rem;align-items:baseline;padding:1.15rem 0;border-bottom:1px solid var(--border)}
.dish h3{margin:0;display:flex;align-items:baseline;gap:.75rem}
.dish h3::after{content:"";flex:1;min-width:1.5rem;border-bottom:2px dotted var(--border);transform:translateY(-.3em)}
.dish .price{margin:0;font-family:var(--display);font-weight:700;font-size:1.1rem;color:var(--accent);font-variant-numeric:tabular-nums;white-space:nowrap}
.dish .about{grid-column:1/-1;margin:0;color:var(--muted);max-width:34rem}
main>section.s-strip{padding:1.05rem 0;background:var(--text);color:var(--bg);overflow:hidden}
.run{display:flex;width:max-content}
.run ul{display:flex;flex:none;list-style:none;margin:0;padding:0}
.run li{display:flex;align-items:center;gap:1.75rem;padding-left:1.75rem;font-family:var(--display);font-size:1.15rem;font-weight:600;white-space:nowrap}
.run li::after{content:"";width:.4rem;height:.4rem;border-radius:50%;background:currentColor}
.tabs{position:relative;margin-top:1.75rem}
.tabs>input,.opt input{position:absolute;opacity:0;margin:0}
.tabs>input{pointer-events:none}
.tablist{display:flex;flex-wrap:wrap;gap:.4rem;padding:.4rem;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)}
.tablist label{padding:.6rem 1.15rem;border-radius:var(--pill);cursor:pointer;font-weight:650;font-size:.95rem;color:var(--muted)}
.tablist label:hover{color:var(--text)}
.pane{display:none;margin-top:1rem;background:var(--surface);border:1px solid var(--border);border-left:5px solid var(--accent);border-radius:var(--radius);padding:calc(var(--pad) + .75rem)}
.pane h3{display:none}
.pane p{max-width:40rem;font-size:1.1rem}
@media print{.pane,.pane h3{display:block}.tablist{display:none}}
.est{counter-reset:est;display:grid;gap:2rem;margin-top:1.75rem}
@media (min-width:56rem){.est{grid-template-columns:1.5fr 1fr;gap:3.5rem;align-items:start}}
fieldset{border:0;margin:0 0 1.75rem;padding:0;min-width:0}
fieldset:last-child{margin-bottom:0}
legend{font-family:var(--display);font-weight:700;font-size:1.1rem;padding:0;margin-bottom:.75rem}
.opts{display:grid;gap:.5rem}
.opt{position:relative;display:block}
.opt input{inset:0;width:100%;height:100%;cursor:pointer}
.box{position:relative;display:flex;justify-content:space-between;align-items:center;gap:1rem;height:100%;padding:.95rem 1.1rem .95rem 3rem;background:var(--surface);border:2px solid var(--border);border-radius:var(--radius);transition:border-color .15s ease-out,background-color .15s ease-out}
.box::before{content:"";position:absolute;left:1.05rem;top:50%;width:1.15rem;height:1.15rem;margin-top:-.575rem;border:2px solid var(--muted);border-radius:50%;background:var(--bg)}
.any .box::before{border-radius:4px}
.opt input:checked+.box{border-color:var(--accent);background:var(--tint)}
.opt input:checked+.box::before{border-color:var(--accent);background:var(--accent);box-shadow:inset 0 0 0 3px var(--tint)}
.opt input:focus-visible+.box{outline:3px solid var(--accent);outline-offset:3px}
.amt{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.sum{background:var(--text);color:var(--bg);border-radius:var(--radius);padding:calc(var(--pad) + .75rem)}
@media (min-width:56rem){.sum{position:sticky;top:6rem}}
.sum .lab{margin:0;font-size:.95rem}
.fig{font-family:var(--display);font-size:clamp(2.8rem,7vw,4.2rem);font-weight:700;line-height:1;letter-spacing:-.03em;margin:.4rem 0 1.1rem;font-variant-numeric:tabular-nums}
.fig .n::after{content:counter(est)}
.sum .note{font-size:.92rem;margin-bottom:.5rem}
.sum .btn{background:var(--bg);color:var(--text);border-color:var(--bg)}
.sum .btn:hover{background:transparent;color:var(--bg)}
.sum a:focus-visible{outline-color:var(--bg)}
.d-serif h1,.d-serif h2{font-weight:500}
.d-serif .lede{font-style:italic}
.d-serif header .wrap{flex-direction:column;justify-content:center;text-align:center;border-bottom:1px solid var(--border)}
.d-serif .brand{font-size:1.5rem;font-weight:500}
.d-serif nav ul{justify-content:center}
.d-sans h1,.d-sans h2{font-weight:800;word-spacing:.08em}
.d-sans h2::before{content:"";display:block;width:2.75rem;height:4px;background:var(--accent);margin-bottom:1.1rem}
.d-sans .l-centered h2::before,.d-sans .s-cta h2::before{margin-left:auto;margin-right:auto}
.d-sans .s-cta h2::before{background:var(--on-accent)}
.d-mono h1,.d-mono h2{font-weight:600;letter-spacing:-.045em}
.d-mono h1{font-size:clamp(2rem,5.4vw,3.5rem)}.d-mono .l-editorial h1{font-size:clamp(2.3rem,8vw,5rem)}
.d-mono .brand,.d-mono nav a,.d-mono .btn,.d-mono h3{font-family:var(--display)}
.d-mono nav a,.d-mono .btn{font-size:.88rem}
.d-mono header .wrap{border-bottom:1px dashed var(--border)}
.d-mono .card,.d-mono .box,.d-mono .pane,.d-mono .tablist{border-style:dashed}.d-mono .s-menu .grid,.d-mono .dish{border-style:dashed}
.d-mono .card{border-style:dashed}.d-mono .l-rows .grid,.d-mono .s-faq .grid,.d-mono footer{border-top-style:dashed}
.d-mono h2::before{content:"/ ";color:var(--accent)}
.d-mono .s-cta h2::before{color:var(--on-accent)}
.d-mono legend,.d-mono .tablist label{font-family:var(--display)}
@media (prefers-reduced-motion:reduce){.run{width:auto}.run,.run ul{flex-wrap:wrap;justify-content:center;row-gap:.4rem}.run ul[aria-hidden]{display:none}}
@media (prefers-reduced-motion:no-preference){
.run{animation:slide 42s linear infinite}
.s-hero h1,.s-hero .lede,.s-hero .act,.s-hero .panel,.s-hero .shot{animation:lift .55s cubic-bezier(.2,.7,.2,1) both}
.s-hero .lede{animation-delay:.07s}.s-hero .act{animation-delay:.14s}.s-hero .panel,.s-hero .shot{animation-delay:.1s}
.pane,details[open]>div{animation:rise .22s cubic-bezier(.2,.7,.2,1) both}
.btn::after,.card,.art,.shot img{transition:transform .18s cubic-bezier(.2,.7,.2,1)}
@supports (animation-timeline:view()){main>section:not(.s-hero):not(.s-strip)>.wrap>*{animation:rise linear both;animation-timeline:view();animation-range:entry 0% entry 42%}}
}
@media (prefers-reduced-motion:no-preference) and (hover:hover) and (pointer:fine){
.s-strip:hover .run{animation-play-state:paused}
.btn:hover::after{transform:translateX(4px)}
.l-cards .card:hover{transform:translateY(-4px)}
.s-gallery .card:hover .art{transform:scale(1.05)}
.s-gallery .card:hover .shot img{transform:scale(1.04)}
}
@media print{*{animation:none!important}header{position:static!important}}
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes lift{from{transform:translateY(18px)}to{transform:none}}
@keyframes slide{to{transform:translateX(-50%)}}
"""

# Tabs with no script: the chosen radio shows the pane in the same position and marks its label. Fixed rules, by position.
TAB_LIMIT = 8
CSS += (",".join(f".tabs>input:nth-of-type({i}):checked~.panes>.pane:nth-of-type({i})" for i in range(1, TAB_LIMIT + 1)) + "{display:block}\n"
        + ",".join(f".tabs>input:nth-of-type({i}):checked~.tablist>label:nth-of-type({i})" for i in range(1, TAB_LIMIT + 1))
        + "{background:var(--accent);color:var(--on-accent)}\n"
        + ",".join(f".tabs>input:nth-of-type({i}):focus-visible~.tablist>label:nth-of-type({i})" for i in range(1, TAB_LIMIT + 1))
        + "{outline:3px solid var(--accent);outline-offset:3px}\n")


def _vars(theme: dict) -> str:
    bg, surface, text, muted, accent, on_accent, border = PALETTES[theme["palette"]]
    band, tint, fill = tones(theme["palette"])
    gap, pad = DENSITY[theme["density"]]
    radius, pill = CORNERS[theme["corners"]]
    return (f":root{{--bg:{bg};--surface:{surface};--text:{text};--muted:{muted};--accent:{accent};--on-accent:{on_accent};"
            f"--border:{border};--band:{band};--tint:{tint};--fill:{fill};--display:{FONTS[theme['display']]};--gap:{gap};--pad:{pad};"
            f"--radius:{radius};--pill:{pill}}}\n")


def _t(text: str) -> str:
    return escape(text, quote=True)


def _paragraphs(text: str, cls: str = "") -> str:
    attr = f' class="{cls}"' if cls else ""
    return "".join(f"<p{attr}>{_t(line.strip())}</p>" for line in text.split("\n") if line.strip())


def _art(token: str) -> str:
    """Artwork on its soft panel, or nothing for "none"."""
    if token not in ART:
        return ""
    return f'<div class="panel"><svg class="art" viewBox="0 0 240 210" aria-hidden="true" focusable="false">{ART[token]}</svg></div>'


def _shot(node: dict, photos: dict) -> str:
    """One of the project's own photos, embedded in the page. The words describing it are its owner's."""
    if not node.get("photo"):
        return ""
    p = photos.get(node["photo"])
    if p is None:    # never drop a picture silently: the caller must supply every photo the page shows
        raise ValueError("a photo on the page was not supplied to the renderer")
    return f'<div class="shot"><img src="{data_uri(p["body"])}" alt="{_t(p["alt"])}" width="{p["width"]}" height="{p["height"]}"></div>'


def _short(heading: str, limit: int = 26) -> str:
    """A heading as a navigation label: whole if it fits, otherwise cut at the end of a word."""
    if len(heading) <= limit:
        return heading
    return heading[:limit + 1].rsplit(" ", 1)[0].rstrip(" ,.;:·-") + "…"


def _button(link: dict | None) -> str:
    return f'<p class="act"><a class="btn" href="#{link["target"]}">{_t(link["label"])}</a></p>' if link else ""


def options(doc: dict) -> list[tuple[str, int]]:
    """Every estimator option that adds to a total, as (id, amount)."""
    return [(o["id"], o["amount"]) for p in doc["pages"] for s in p["sections"] for g in s.get("groups", ()) for o in g["options"] if o["amount"]]


def _sums(doc: dict) -> str:
    """The estimator's arithmetic. A chosen option adds its amount to a CSS counter and the total shows that counter,
    so the page adds up with no script. Ids and amounts are validated before they get here."""
    return "".join(f"#{node}:checked{{counter-increment:est {amount}}}\n" for node, amount in options(doc))


def _estimator(s: dict) -> str:
    asks = ""
    for g in s["groups"]:
        one = g["mode"] == "one"
        rows = ""
        for n, o in enumerate(g["options"]):
            kind = f'type="radio" name="{g["id"]}"' if one else 'type="checkbox"'
            price = _t(money(s["currency"], o["amount"])) if o["amount"] else "Included"
            rows += (f'<label class="opt"><input {kind} id="{o["id"]}"{" checked" if one and n == 0 else ""}>'
                     f'<span class="box"><span>{_t(o["title"])}</span><span class="amt">{price}</span></span></label>')
        asks += f'<fieldset id="{g["id"]}" class="{"one" if one else "any"}"><legend>{_t(g["title"])}</legend><div class="opts">{rows}</div></fieldset>'
    total = (f'<div class="sum"><p class="lab">{_t(s["total"])}</p><p class="fig"><span>{SYMBOLS[s["currency"]]}</span><span class="n"></span></p>'
             f'{_paragraphs(s["note"], "note")}{_button(s["link"])}</div>')
    return f'<div class="est"><div class="asks">{asks}</div>{total}</div>'


def _section(s: dict, photos: dict) -> str:
    sid, kind = s["id"], s["kind"]
    layout = (f' l-{s["layout"]}' if s.get("layout") else "") + (" has-shot" if s.get("photo") else "")
    open_tag = f'<section id="{sid}" class="s-{kind}{layout}" aria-labelledby="{sid}-h"><div class="wrap">'
    close = "</div></section>"
    if kind == "hero":
        h1 = f'<h1 id="{sid}-h">{_t(s["heading"])}</h1>'
        rest = f'{_paragraphs(s["body"], "lede")}{_button(s.get("link"))}'
        shot = _shot(s, photos)
        art = shot or _art(s["art"])
        if s["layout"] == "centered":      # emblem, then everything on one centred axis; a photo goes under the words, full width
            return open_tag + (h1 + rest + shot if shot else art + h1 + rest) + close
        if s["layout"] == "editorial":     # the headline spans the page; the words and a small picture sit under it
            return open_tag + h1 + f"<div>{rest}</div>" + art + close
        return open_tag + f"<div>{h1}{rest}</div>" + art + close
    head = f'<h2 id="{sid}-h">{_t(s["heading"])}</h2>'
    if kind == "text" and s.get("photo"):   # words and a picture side by side
        return open_tag + f'<div class="duo"><div>{head}<div class="prose">{_paragraphs(s["body"])}</div></div>{_shot(s, photos)}</div>' + close
    if kind in ("text", "contact"):
        return open_tag + head + f'<div class="prose">{_paragraphs(s["body"])}</div>' + close
    if kind == "cta":
        return open_tag + head + f'<div class="prose">{_paragraphs(s["body"])}{_button(s["link"])}</div>' + close
    if kind == "group" and s["layout"] == "tabs":
        items = s["items"][:TAB_LIMIT]
        radios = "".join(f'<input type="radio" name="{sid}" id="{i["id"]}"{" checked" if n == 0 else ""}>' for n, i in enumerate(items))
        labels = "".join(f'<label for="{i["id"]}">{_t(i["title"])}</label>' for i in items)
        panes = "".join(f'<div class="pane"><h3>{_t(i["title"])}</h3>{_paragraphs(i["body"])}</div>' for i in items)
        return open_tag + head + f'<div class="tabs">{radios}<div class="tablist">{labels}</div><div class="panes">{panes}</div></div>' + close
    if kind == "menu":
        items = "".join(f'<li class="dish" id="{i["id"]}"><h3>{_t(i["title"])}</h3><p class="price">{_t(i["price"])}</p><p class="about">{_t(i["body"])}</p></li>'
                        for i in s["items"])
        return open_tag + head + f'<ul class="grid{" many" if len(s["items"]) > 4 else ""}">{items}</ul>' + close
    if kind == "estimator":
        return open_tag + head + f'<div class="prose">{_paragraphs(s["body"])}</div>' + _estimator(s) + close
    if kind == "strip":                    # a moving line of short phrases; the repeats are hidden from assistive technology
        first = "".join(f'<li id="{i["id"]}">{_t(i["title"])}</li>' for i in s["items"])
        again = "".join(f'<li>{_t(i["title"])}</li>' for i in s["items"])
        copies = 2 * ceil(12 / len(s["items"]))
        return (f'<section id="{sid}" class="s-strip" aria-labelledby="{sid}-h"><h2 class="vh" id="{sid}-h">{_t(s["heading"])}</h2>'
                f'<div class="run"><ul>{first}</ul>{(chr(60) + "ul aria-hidden=" + chr(34) + "true" + chr(34) + ">" + again + "</ul>") * (copies - 1)}</div></section>')
    if kind == "group":
        tag = "ol" if s.get("layout") == "steps" else "ul"
        items = "".join(f'<li class="card" id="{i["id"]}"><h3>{_t(i["title"])}</h3><div>{_paragraphs(i["body"])}</div></li>' for i in s["items"])
        return open_tag + head + f'<{tag} class="grid">{items}</{tag}>' + close
    if kind == "faq":                      # questions open and close without any script
        items = "".join(f'<li class="card" id="{i["id"]}"><details><summary><h3>{_t(i["title"])}</h3></summary><div>{_paragraphs(i["body"])}</div></details></li>'
                        for i in s["items"])
        return open_tag + head + f'<ul class="grid">{items}</ul>' + close
    if kind == "gallery":
        items = "".join(f'<li class="card" id="{i["id"]}"><figure>{_shot(i, photos) or _art(i["art"])}<figcaption>{_t(i["caption"])}</figcaption></figure></li>' for i in s["items"])
        return open_tag + head + f'<ul class="grid">{items}</ul>' + close
    raise ValueError("unknown section kind")


def render(doc: dict, photos: dict | None = None) -> bytes:
    """Render a document that already passed document.validate_document. One page for now.

    `photos` maps each photo id the page shows to {"body": JPEG bytes, "alt", "width", "height"}. Photos are embedded in
    the file, so the preview, the export and a copy opened offline are the same bytes and nothing is fetched.
    """
    photos = photos or {}
    if len(doc["pages"]) != 1:
        raise ValueError("this renderer produces single-page sites")
    page = doc["pages"][0]
    theme = doc["theme"]
    css = _vars(theme) + CSS + _sums(doc)
    digest = base64.b64encode(hashlib.sha256(css.encode("utf-8")).digest()).decode("ascii")
    csp = f"default-src 'none'; style-src 'sha256-{digest}'; base-uri 'none'; form-action 'none'"
    if photo_slots(doc):
        csp += "; img-src data:"    # only pictures that are inside this file
    nav = "".join(f'<li><a href="#{s["id"]}">{_t(_short(s["heading"]))}</a></li>' for s in [s for s in page["sections"][1:] if s["kind"] not in ("strip", "cta")][:5])
    html = (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        f'<meta http-equiv="Content-Security-Policy" content="{csp}">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f'<title>{_t(page["title"])}</title>\n'
        f'<meta name="description" content="{_t(page["description"])}">\n'
        f'<meta name="generator" content="{RENDERER_VERSION}">\n'
        f"<style>{css}</style>\n</head>\n"
        f'<body class="d-{theme["display"]}">\n'
        '<a class="skip" href="#top">Skip to content</a>\n'
        f'<header><div class="wrap"><p class="brand">{_t(doc["name"])}</p><nav aria-label="{_t(page["label"])}"><ul>{nav}</ul></nav></div></header>\n'
        f'<main id="top">\n{chr(10).join(_section(s, photos) for s in page["sections"])}\n</main>\n'
        f'<footer><div class="wrap"><div><p class="brand">{_t(doc["name"])}</p><p class="tag">{_t(page["description"])}</p></div>'
        f'<ul>{nav}<li><a href="#top">Back to top</a></li></ul></div></footer>\n'
        "</body>\n</html>\n"
    )
    return html.encode("utf-8")
