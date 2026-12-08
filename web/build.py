"""Build the GitHub Pages version of Clayworks Studio from the artifact page.
usage: python3 build.py <API_BASE> [OUT_DIR]            → writes OUT_DIR/index.html (default docs/; local dev uses .local-site/)
       python3 build.py <API_BASE> [OUT_DIR] --native   → the iOS app's bundle (default native/www/): no service worker or
                                                           PWA files, fonts bundled from npm, web/native.js for links/print
"""
import os, sys
D = os.path.dirname(os.path.abspath(__file__))
NATIVE = "--native" in sys.argv
args = [a for a in sys.argv[1:] if a != "--native"]
api = args[0] if args else "__API_BASE__"
s = open(os.path.join(D, "..", "app", "clayworks.html")).read()
shim = open(os.path.join(D, "shim.js")).read().replace("__API_BASE__", api.rstrip("/"))

def rep(a, b, count=1):
    global s
    assert s.count(a) == count, (a[:70], s.count(a))
    s = s.replace(a, b)

rep("<title>Your Studio</title>", "<title>Clayworks Studio</title>")
rep('<span class="brand-name">Your Studio</span>', '<span class="brand-name">Clayworks Studio</span>')
rep('aria-label="Your Studio, home"', 'aria-label="Clayworks Studio, home"')
rep('<meta name="claude:viewport-fit-sides" content="cover">\n', "")
rep("Open Your Studio in claude.ai while signed in to keep your studio on your account across devices.",
    "Log in to sync your shelves across devices.")
rep('function saveLocal(){try{localStorage.setItem("stainlab-studio",JSON.stringify(allDocs()))}catch{}}',
    'function saveLocal(){try{localStorage.setItem("stainlab-studio",JSON.stringify(allDocs()))}catch{};cwQueueSync()}')
rep('if(storeMode==="local"){n.hidden=false;', 'if(storeMode==="local"&&!CW.token){n.hidden=false;')
rep("Recipe generation isn't available here. Open the page in claude.ai while signed in.", "Log in to get recipes.")
# header user box + login overlay
rep('<div class="acct" id="acct"></div>', '<div class="acct" id="acct"><div class="cw-user" id="cwUser"></div></div>')
login = '''<div class="cw-login" id="cwLogin" hidden>
  <form class="cw-card" id="cwForm">
    <h2>Clayworks Studio</h2>
    <p class="note">Log in to your studio.</p>
    <div class="field"><label for="cwName">Username</label><input type="text" id="cwName" autocomplete="username" autocapitalize="none" required></div>
    <div class="field"><label for="cwPass">Password</label><input type="password" id="cwPass" autocomplete="current-password" required></div>
    <button class="btn" type="submit">Log in</button>
    <p class="status err" id="cwMsg" role="alert"></p>
  </form>
</div>
'''
css = '''
.cw-user{position:relative}
.cw-avatar{width:38px;height:38px;border-radius:50%;border:1px solid var(--line);display:grid;place-items:center;cursor:pointer;
  font:600 15px var(--body);color:var(--tint-purple-ink);background:var(--tint-purple);border:1px solid var(--tint-purple-line);transition:box-shadow .15s}
.cw-avatar:hover,.cw-avatar[aria-expanded="true"]{box-shadow:0 0 0 3px var(--purple-200)}
.cw-menu{position:absolute;right:0;top:calc(100% + 10px);width:min(280px,calc(100vw - 32px));z-index:30;display:grid;gap:14px;padding:16px;
  background:var(--surface);border:1px solid var(--line);border-radius:16px;box-shadow:0 18px 50px rgba(0,0,0,.14)}
.cw-menu .who{display:flex;gap:12px;align-items:center}
.cw-menu .who .cw-avatar{cursor:default;box-shadow:none}
.cw-menu .who b{display:block;font:500 20px/1.1 var(--display);letter-spacing:-.01em}
.cw-menu .who small{color:var(--muted);font-size:12px}
.cw-spend{display:grid;gap:6px;background:var(--purple-50);border-radius:12px;padding:12px}
.cw-spend .lbl{font-family:var(--mono)}
.cw-spend .amt{font:400 28px/1 var(--display);letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.cw-spend .amt span{font:400 13px var(--body);color:var(--muted);letter-spacing:0;margin-left:4px}
.cw-spend .note{font-size:12px}
.cw-mitem{display:flex;align-items:center;width:100%;border:0;background:none;text-align:left;font:500 15px var(--body);color:var(--accent);padding:9px 10px;margin:0 -6px;width:calc(100% + 12px);border-radius:10px;cursor:pointer;transition:background .15s}
.cw-mitem:hover{background:var(--wash)}
.cw-mitem.out{color:var(--muted);border-top:1px solid var(--line);border-radius:0 0 10px 10px;margin-top:2px;padding-top:12px}
.cw-mitem.out:hover{color:var(--ink)}
.cw-menu{gap:4px!important}
.cw-menu .cw-spend{margin:10px 0 8px}
.cw-meter{width:100%;height:6px;border-radius:999px;background:var(--line);overflow:hidden;display:block}
.cw-dialog{width:min(520px,calc(100vw - 32px));max-height:calc(100vh - 64px);border:1px solid var(--line);border-radius:18px;padding:0;background:var(--surface);color:var(--ink);box-shadow:0 30px 80px rgba(0,0,0,.18)}
.cw-dialog::backdrop{background:rgba(20,18,24,.35)}
.cw-dhead{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:18px 20px 0}
.cw-dhead h2{margin:0;font:400 26px/1.1 var(--display);letter-spacing:-.02em}
.cw-dbody{padding:14px 20px 20px;display:grid;gap:12px;overflow:auto}
.cw-ideaform{display:grid;gap:10px}
.cw-ideaform textarea{width:100%;font:inherit;min-height:120px;border-radius:12px}
.cw-idea{display:grid;gap:6px;border:1px solid var(--line);border-radius:12px;padding:12px;background:var(--bg)}
.cw-idea.done{opacity:.6}
.cw-idea p{margin:0;white-space:pre-wrap}
.cw-idea .ghost{justify-self:start}
.cw-ideameta{display:flex;gap:8px;align-items:baseline;font-size:12.5px;color:var(--muted)}
.cw-ideameta b{color:var(--ink);font-size:14px}
.cw-meter i{display:block;height:100%;background:var(--ok)}.cw-meter i.full{background:var(--warn)}
.cw-login{position:fixed;inset:0;z-index:50;background:var(--bg);display:grid;place-items:center;
  padding:max(16px,env(safe-area-inset-top,0px)) max(16px,env(safe-area-inset-right,0px)) max(16px,env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px))}
.cw-card{width:min(380px,100%);display:grid;gap:16px;background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:28px;box-shadow:0 24px 80px rgba(0,0,0,.08)}

.cw-card h2{font-family:var(--display);font-weight:400;font-size:36px;letter-spacing:-.03em;line-height:1}
</style>'''
rep("</style>", css)
i = s.index("<script")
s = s[:i] + login + s[i:]
# bridge runs before the app script (window.claude must exist at boot)
i = s.index("<script>\n/* ---------- Catalog")
if NATIVE:  # the app's links/print/share go through Capacitor; read by the shim (no service worker in the app)
    shim = "const CW_NATIVE = true;\n" + shim + "\n" + open(os.path.join(D, "native.js")).read()
else:
    shim = "const CW_NATIVE = false;\n" + shim
s = s[:i] + "<script>\n" + shim + "\n</script>\n" + s[i:]
GFONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght,SOFT@9..144,300..500,100&family=Inter+Tight:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap">'
if NATIVE: rep(GFONTS, '<link rel="stylesheet" href="fonts/fonts.css">')
# standalone document skeleton
j = s.index("</style>") + len("</style>")
# installable app: manifest, icons, iPhone launch screens, offline service worker (GitHub build only)
import hashlib, json, shutil
LAUNCH = [(1290, 2796, 430, 932, 3), (1179, 2556, 393, 852, 3), (1284, 2778, 428, 926, 3), (1170, 2532, 390, 844, 3),
          (1125, 2436, 375, 812, 3), (1242, 2688, 414, 896, 3), (828, 1792, 414, 896, 2), (750, 1334, 375, 667, 2)]
pwa_head = ('<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n'
    '<meta name="apple-mobile-web-app-title" content="Clayworks">\n<meta name="apple-mobile-web-app-status-bar-style" content="default">\n'
    '<meta name="theme-color" content="#FCF9F5" media="(prefers-color-scheme: light)">\n<meta name="theme-color" content="#1E1C22" media="(prefers-color-scheme: dark)">\n'
    '<meta name="format-detection" content="telephone=no">\n<link rel="manifest" href="manifest.webmanifest">\n'
    '<link rel="icon" type="image/png" sizes="192x192" href="icons/icon-192.png">\n<link rel="apple-touch-icon" href="icons/icon-180.png">\n'
    + "".join(f'<link rel="apple-touch-startup-image" href="icons/launch-{w}x{h}.png" media="(device-width: {cw}px) and (device-height: {ch}px) and (-webkit-device-pixel-ratio: {dpr}) and (orientation: portrait)">\n' for w, h, cw, ch, dpr in LAUNCH))
if NATIVE: pwa_head = ('<meta name="format-detection" content="telephone=no">\n'
    '<meta name="theme-color" content="#FCF9F5" media="(prefers-color-scheme: light)">\n<meta name="theme-color" content="#1E1C22" media="(prefers-color-scheme: dark)">\n')
s = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
     '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n' + pwa_head +
     '<style>[hidden]{display:none!important}img{max-width:100%}body{margin:0}</style>\n'
     + s[:j] + "\n</head>\n<body>\n" + s[j:] + "\n</body>\n</html>\n")
out = args[1] if len(args) > 1 else os.path.join(D, "..", "native" if NATIVE else "docs", *(["www"] if NATIVE else []))
os.makedirs(out, exist_ok=True)
if NATIVE:  # an app, not a page: no zoom-on-focus when a form field is under 16px
    s = s.replace("initial-scale=1,viewport-fit=cover", "initial-scale=1,maximum-scale=1,viewport-fit=cover", 1)
open(os.path.join(out, "index.html"), "w").write(s)
if NATIVE:  # bundle the three app fonts (OFL) so the app never calls Google Fonts and works offline from first launch
    fs = os.path.join(D, "..", "native", "node_modules", "@fontsource-variable")
    fo = os.path.join(out, "fonts"); os.makedirs(fo, exist_ok=True)
    css = []
    for fam, pkg, file, axes in [("Fraunces", "fraunces", "fraunces-latin-full-normal.woff2", "font-weight:100 900"),
                                 ("Inter Tight", "inter-tight", "inter-tight-latin-wght-normal.woff2", "font-weight:100 900"),
                                 ("JetBrains Mono", "jetbrains-mono", "jetbrains-mono-latin-wght-normal.woff2", "font-weight:100 800")]:
        src = os.path.join(fs, pkg, "files", file)
        assert os.path.exists(src), "run npm install in native/ first (" + src + ")"
        shutil.copy(src, os.path.join(fo, file))
        css.append("@font-face{font-family:\"%s\";font-style:normal;font-display:swap;%s;src:url(%s) format(\"woff2-variations\")}" % (fam, axes, file))
    open(os.path.join(fo, "fonts.css"), "w").write("\n".join(css) + "\n")
    print("wrote", os.path.relpath(os.path.join(out, "index.html"), os.path.join(D, "..")), len(s), "bytes (native), API_BASE =", api)
    sys.exit()
manifest = {"name": "Clayworks Studio", "short_name": "Clayworks", "description": "Glaze and stain recipes, your studio shelves and test notes.",
            "start_url": "./#ask", "scope": "./", "display": "standalone", "orientation": "portrait",
            "background_color": "#FCF9F5", "theme_color": "#FCF9F5",
            "icons": [{"src": "icons/icon-192.png", "sizes": "192x192", "type": "image/png"}, {"src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
                      {"src": "icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}]}
open(os.path.join(out, "manifest.webmanifest"), "w").write(json.dumps(manifest, indent=1))
shutil.copytree(os.path.join(D, "icons"), os.path.join(out, "icons"), dirs_exist_ok=True)
open(os.path.join(out, "sw.js"), "w").write(open(os.path.join(D, "sw.js")).read().replace("__VERSION__", "cw-" + hashlib.sha1(s.encode()).hexdigest()[:10]))
open(os.path.join(out, ".nojekyll"), "w").write("")
shutil.copy(os.path.join(D, "privacy.html"), os.path.join(out, "privacy.html"))  # App Store privacy policy URL
print("wrote", os.path.join(os.path.relpath(out, os.path.join(D, "..")), "index.html"), len(s), "bytes, API_BASE =", api)
