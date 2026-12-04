# Renders the hero images (README banners, gallery preview) from template.html with real takes in assets/.
import os, shutil, subprocess, sys
t = open('template.html').read()
themes = {
 'dark': dict(BG='linear-gradient(135deg,#1b0b3d 0%,#3b1690 48%,#6d28d9 100%)', INK='#ffffff', MUTED='rgba(235,228,255,.78)', DIM='rgba(255,255,255,.55)', KICK='#d8c8ff', DOT='rgba(255,255,255,.22)', TAG='#ffffff', TAGINK='#2a0f6b', CODEBG='rgba(60,20,140,.10)',
   G1='left:760px;top:-120px;width:520px;height:420px;background:#a855f7;opacity:.45', G2='left:520px;top:420px;width:520px;height:360px;background:#00b8a9;opacity:.22'),
 'light': dict(BG='linear-gradient(135deg,#faf7ff 0%,#efe8ff 55%,#dccbff 100%)', INK='#16112a', MUTED='#4d4766', DIM='#8b84a8', KICK='#6d28d9', DOT='rgba(60,20,140,.16)', TAG='#6d28d9', TAGINK='#ffffff', CODEBG='rgba(255,255,255,.16)',
   G1='left:760px;top:-120px;width:520px;height:420px;background:#c4a5ff;opacity:.55', G2='left:560px;top:430px;width:520px;height:360px;background:#7dd3c8;opacity:.35'),
}
layouts = {}
exec(open('layouts.py').read())
out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/hero'
for name, lay in layouts.items():
    for th in lay.get('themes', themes):
        s = t
        for k, v in {**lay, **themes[th]}.items():
            if k != 'themes': s = s.replace(f'__{k}__', str(v))
        d = f'build/{name}-{th}'
        os.makedirs(d, exist_ok=True)
        open(f'{d}/index.html', 'w').write(s)
        shutil.copytree('assets', f'{d}/assets', dirs_exist_ok=True)
        for f in ('hyperframes.json', 'package.json'): shutil.copy(f, d)
        r = subprocess.run(['npx', '--yes', 'hyperframes@0.9.104', 'snapshot', d, '--at', '0', '--no-end', '-o', f'{out}/{name}-{th}'], capture_output=True, text=True,
                           env={**os.environ, 'HYPERFRAMES_NO_TELEMETRY': '1', 'DO_NOT_TRACK': '1'})
        print(name, th, r.returncode)
