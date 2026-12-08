from pathlib import Path
import json, shutil, hashlib, io, math
from PIL import Image, ImageDraw, ImageFont
import cairosvg, numpy as np
R=Path(__file__).resolve().parents[1]; R.mkdir(exist_ok=True)
src=R/'reference/approved-reference.webp'
# Trace reference in its original pixel coordinate system, normalized by SVG viewBox.
left='M102 207 C175 159 280 169 365 281 L365 532 C312 506 265 521 198 600 L213 501 C130 490 95 421 102 207 Z'
right='M658 207 C585 159 480 169 396 281 L396 532 C449 506 496 521 565 600 L550 501 C633 490 665 421 658 207 Z'
# Original silhouette centered within the actual screenshot dimensions.
D='''<linearGradient id="l" x1="0.20" y1="0" x2="0.78" y2="1"><stop stop-color="#8BFF91"/><stop offset=".40" stop-color="#13C9A1"/><stop offset=".78" stop-color="#10BDBB"/><stop offset="1" stop-color="#75F6CB"/></linearGradient><linearGradient id="r" x1="0.15" y1="0" x2="0.8" y2="1"><stop stop-color="#FFD39A"/><stop offset=".40" stop-color="#FF8069"/><stop offset=".75" stop-color="#EC4054"/><stop offset="1" stop-color="#FF6371"/></linearGradient><radialGradient id="bg" cx="50%" cy="47%" r="72%"><stop stop-color="#061E25"/><stop offset=".64" stop-color="#073237"/><stop offset="1" stop-color="#11645C"/></radialGradient>'''
def write(p,b):
 p=R/p;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(b);return p
def svg(mark='color',bg=None,scale=1,rounded=False):
 colors={'color':('url(#l)','url(#r)'),'black':('#111111','#111111'),'white':('#FFFFFF','#FFFFFF'),'flat':('#10BDA5','#F45760'),'tint':('#B4B4B4','#B4B4B4')}; a,b=colors[mark]
 background='' if bg is None else f'<rect width="1024" height="1024" rx="{220 if rounded else 0}" fill="{bg}"/>'
 # mark original width 556, centered around x380, y390; normal mark width ~800
 f=1.44*scale
 return f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>{D}</defs>{background}<g transform="translate(512 512) scale({f}) translate(-380 -390)"><path d="{left}" fill="{a}"/><path d="{right}" fill="{b}"/></g></svg>'
def png(p,s,n,opaque=False):
 path=R/p;path.parent.mkdir(parents=True,exist_ok=True); im=Image.open(io.BytesIO(cairosvg.svg2png(bytestring=s.encode(),output_width=n,output_height=n)))
 if opaque: im=im.convert('RGB')
 im.save(path,optimize=True);return path
(R/'reference').mkdir(exist_ok=True);None
full=svg(bg='url(#bg)'); rounded=svg(bg='url(#bg)',rounded=True); color=svg(); flat=svg('flat'); black=svg('black'); white=svg('white'); safe=svg(bg='url(#bg)',scale=.79); adaptive=svg(scale=.65); mono=svg('white',scale=.65)
for name,s in [('symbol-gradient',color),('symbol-flat',flat),('symbol-black',black),('symbol-white',white),('app-full-bleed',full),('app-rounded-preview',rounded),('app-maskable',safe)]:
 write(f'masters/{name}.svg',s);png(f'masters/{name}.png',s,1024)
# Web
write('web/favicon.svg',svg(bg='url(#bg)',rounded=True));write('web/safari-pinned-tab.svg',black.replace('#111111','#000000'))
for n in [16,32,48,64,96,128,180,192,256,512]:png(f'web/icons/icon-{n}.png',rounded,n)
for n in [120,152,167,180]:png(f'web/icons/apple-touch-icon-{n}.png',full,n,True)
for n in [192,512]:
 png(f'web/icons/pwa-{n}.png',full,n,True);png(f'web/icons/maskable-{n}.png',safe,n,True);png(f'web/icons/monochrome-{n}.png',white,n)
im=Image.open(R/'masters/app-rounded-preview.png');im.save(R/'web/favicon.ico',sizes=[(16,16),(32,32),(48,48),(64,64)])
icons=[{'src':f'/icons/{kind}-{n}.png','sizes':f'{n}x{n}','type':'image/png','purpose':purpose} for kind,purpose in [('pwa','any'),('maskable','maskable'),('monochrome','monochrome')] for n in [192,512]]
write('web/manifest.webmanifest',json.dumps({'name':'LusoLex','short_name':'LusoLex','start_url':'/','display':'standalone','theme_color':'#061E25','background_color':'#061E25','icons':icons},indent=2))
write('web/head.html','<link rel="icon" href="/favicon.ico" sizes="any">\n<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon-180.png">\n<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#061E25">\n')
# Apple single-size appiconset plus dark and tinted
apple='apple/Assets.xcassets/AppIcon.appiconset'; dark=svg(bg='#03171D'); tinted=svg('tint',bg='#202020')
entries=[]
for name,s,appearance in [('AppIcon',full,None),('AppIcon-dark',dark,'dark'),('AppIcon-tinted',tinted,'tinted')]:
 png(f'{apple}/{name}.png',s,1024,True); e={'idiom':'universal','platform':'ios','size':'1024x1024','filename':name+'.png'}
 if appearance:e['appearances']=[{'appearance':'luminosity','value':appearance}]
 entries.append(e)
write(f'{apple}/Contents.json',json.dumps({'images':entries,'info':{'author':'xcode','version':1}},indent=2));write('apple/Assets.xcassets/Contents.json','{"info":{"author":"xcode","version":1}}')
# Icon Composer source layers, no fake .icon project
bgonly=f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><defs>{D}</defs><rect width="1024" height="1024" fill="url(#bg)"/></svg>'
write('apple/IconComposer/background.svg',bgonly);write('apple/IconComposer/foreground.svg',color);write('apple/IconComposer/monochrome.svg',white)
for n in [16,32,64,128,256,512,1024]:png(f'apple/macOS/icon-{n}.png',rounded,n)
im.save(R/'apple/macOS/LusoLex.icns')
# Android layer radius <= 33/108: width 0.65*~.78= .508; height .39 => circ radius .32 approx; check actual pixel radius and tighten if needed
adaptive=svg(scale=.60);mono=svg('white',scale=.60)
write('android/source/foreground.svg',adaptive);write('android/source/background.svg',bgonly);write('android/source/monochrome.svg',mono)
for density,n in [('mdpi',108),('hdpi',162),('xhdpi',216),('xxhdpi',324),('xxxhdpi',432)]:
 for name,s in [('foreground',adaptive),('background',bgonly),('monochrome',mono)]:png(f'android/res/drawable-{density}/ic_launcher_{name}.png',s,n)
 for name in ['ic_launcher','ic_launcher_round']:png(f'android/res/mipmap-{density}/{name}.png',rounded,round(n*48/108))
for api in [26,33]:
 for name in ['ic_launcher','ic_launcher_round']:
  write(f'android/res/mipmap-anydpi-v{api}/{name}.xml','<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n<background android:drawable="@drawable/ic_launcher_background"/>\n<foreground android:drawable="@drawable/ic_launcher_foreground"/>\n'+('<monochrome android:drawable="@drawable/ic_launcher_monochrome"/>\n' if api==33 else '')+'</adaptive-icon>')
png('android/play-store/icon-512.png',full,512,False)
# status bar white only, transparent
for density,n in [('mdpi',24),('hdpi',36),('xhdpi',48),('xxhdpi',72),('xxxhdpi',96)]:png(f'android/res/drawable-{density}/ic_notification.png',white,n)
# Desktop
im.save(R/'windows/LusoLex.ico',sizes=[(16,16),(24,24),(32,32),(40,40),(48,48),(64,64),(128,128),(256,256)])
for n in [16,24,32,48,64,128,256,512]:png(f'linux/hicolor/{n}x{n}/apps/lusolex.png',rounded,n)
write('linux/hicolor/scalable/apps/lusolex.svg',rounded)
for n in [44,150,310]:png(f'windows/Square{n}x{n}Logo.png',full,n,True)
# design tokens
write('brand/tokens.json',json.dumps({'version':'1.0.0','background':'#061E25','green':'#13C9A1','teal':'#10BDBB','mint':'#8BFF91','coral':'#FF8069','red':'#EC4054','peach':'#FFD39A'},indent=2))
write('brand/tokens.css',':root { --lusolex-ink: #061E25; --lusolex-green: #13C9A1; --lusolex-teal: #10BDBB; --lusolex-coral: #FF8069; --lusolex-red: #EC4054; }')
# validate geometry from rendered alpha masks
for label,s,limit in [('PWA',svg(scale=.79),.4),('Android',adaptive,33/108)]:
 a=np.array(Image.open(io.BytesIO(cairosvg.svg2png(bytestring=s.encode(),output_width=1024,output_height=1024))))[:,:,3]; y,x=np.where(a>5); radius=np.sqrt((x-511.5)**2+(y-511.5)**2).max()/1024; print(label,radius,limit);assert radius<=limit
assert (R/'android/play-store/icon-512.png').stat().st_size<1024*1024
# contact sheet visual check
canvas=Image.new('RGB',(1100,680),'#f1f3f5');d=ImageDraw.Draw(canvas);font='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';bold='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';d.text((32,25),'LusoLex / Icon library v1.0',font=ImageFont.truetype(bold,30),fill='#14252a');d.text((32,70),'Reference-derived vector artwork • platform previews',font=ImageFont.truetype(font,18),fill='#44555a')
for i,(label,s) in enumerate([('Original reference',None),('Launcher preview',rounded),('Transparent symbol',color),('Monochrome',black),('Maskable icon',safe)]):
 x=32+i*210;y=130
 p=Image.open(src).convert('RGBA') if s is None else Image.open(io.BytesIO(cairosvg.svg2png(bytestring=s.encode(),output_width=180,output_height=180))).convert('RGBA');p.thumbnail((180,180));canvas.paste(p,(x,y),p);d.text((x,y+192),label,font=ImageFont.truetype(font,14),fill='#14252a')
d.text((32,385),'Actual-size previews',font=ImageFont.truetype(bold,22),fill='#14252a');x=32
for n in [16,24,32,48,64,96,128]:
 p=im.resize((n,n),Image.Resampling.LANCZOS);canvas.paste(p,(x,440),p);d.text((x,580),f'{n}px',font=ImageFont.truetype(font,14),fill='#14252a');x+=n+50
canvas.save(R/'preview.png')
