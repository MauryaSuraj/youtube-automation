"""CPU 2D cutout compositor. Only called with server-validated local image paths."""
import json
import math
import sys
import wave
import array
import random
from functools import lru_cache
from PIL import Image, ImageChops, ImageOps, ImageFilter, ImageDraw

Image.MAX_IMAGE_PIXELS = 4096 * 4096


def load(path):
    with Image.open(path) as image:
        if max(image.size) > 4096:
            raise ValueError("Image exceeds 4096 pixels")
        return image.convert("RGBA")


def sprite(path):
    image = load(path)
    r, g, b, a = image.split()
    # Preserve already transparent PNGs. Otherwise remove only a dominant green screen,
    # not arbitrary scenery or a real person's background.
    if a.getextrema()[0] == 255:
        green = ImageChops.subtract(g, ImageChops.lighter(r, b))
        mask = green.point(lambda v: 255 if v >= 55 else 0)
        # Require green at the four corners so ordinary portraits cannot be used as sprites.
        w, h = image.size
        if sum(mask.getpixel(p) > 0 for p in [(0, 0), (w-1, 0), (0, h-1), (w-1, h-1)]) < 3:
            raise ValueError("Character needs transparent PNG or solid green-screen background; regenerate or upload a cutout.")
        a = ImageChops.invert(mask).filter(ImageFilter.GaussianBlur(.5))
        image.putalpha(a)
    # Fail rather than silently output a blank sprite or an opaque rectangle.
    histogram = a.histogram()
    visible = sum(histogram[32:]) / (image.width * image.height)
    if not .04 <= visible <= .92:
        raise ValueError("Cutout alpha invalid: use a full-body subject with an isolated background.")
    box = a.point(lambda v: 255 if v > 24 else 0).getbbox()
    return image.crop(box)


def mouth_active(plan, layer, frame, audio):
    if audio is None or layer.get("lipSync") != "amplitude":
        return False
    samples, rate, segments = audio
    second = frame / plan["fps"]
    # A speaker's mouth only moves during their own recorded dialogue.
    elapsed = 0
    for segment in segments:
        end = elapsed + segment["durationSeconds"]
        if elapsed <= second < end:
            if segment["speaker"] != layer["characterId"]:
                return False
            break
        elapsed = end
    else:
        return False
    start = int(second * rate)
    values = samples[start:start+max(1,rate//plan["fps"])]
    rms = math.sqrt(sum(v*v for v in values)/max(1,len(values)))
    return rms > 360 and frame % 6 < 4


@lru_cache(maxsize=8)
def particles(w, h):
    rng = random.Random(5619)
    return tuple((rng.uniform(0,w),rng.uniform(0,h),rng.uniform(.35,1)) for _ in range(100))


def atmosphere(scene, preset, seconds):
    if preset in (None, "none"):
        return scene
    w,h = scene.size
    overlay = Image.new("RGBA",(w,h))
    draw = ImageDraw.Draw(overlay)
    if preset == "fog":
        # Soft low-resolution fog bands; no abrupt transitions or flashing.
        small = Image.new("RGBA",(max(1,w//8),max(1,h//8)))
        sw,sh=small.size
        haze=ImageDraw.Draw(small)
        for i in range(4):
            x=sw*(.18+.27*i)+math.sin(seconds*.42+i)*sw*.19
            y=sh*(.48+.13*i)
            haze.ellipse((x-sw*.51,y-sh*.12,x+sw*.51,y+sh*.12),fill=(155,171,183,34+i*5))
        overlay=small.filter(ImageFilter.GaussianBlur(max(2,sw*.07))).resize((w,h),Image.Resampling.BILINEAR)
    elif preset in ("rain","dust"):
        for x,y,z in particles(w,h):
            if preset=="rain":
                x=(x-seconds*62*z)%w; y=(y+seconds*560*z)%h
                draw.line((x,y,x-7*z,y+22*z),fill=(168,191,214,round(36*z)),width=1)
            else:
                x=(x+seconds*15*z)%w; y=(y+math.sin(seconds*.5+z)*18)%h
                r=1.1*z; draw.ellipse((x-r,y-r,x+r,y+r),fill=(219,188,142,round(52*z)))
    elif preset == "uneasy-light":
        # A slow, low-amplitude lamp variation, not a strobe.
        overlay.paste((20,25,39,round(21+8*math.sin(seconds*1.6))), (0,0,w,h))
    elif preset == "night":
        overlay.paste((15,26,60,30),(0,0,w,h))
    return Image.alpha_composite(scene,overlay)


def render(plan, frame, background, sprites, audio=None):
    w, h = plan["width"], plan["height"]
    fps = plan["fps"]
    total = plan["durationSeconds"] * fps
    t = frame / max(1, total - 1)
    ease = t*t*(3-2*t)
    preset = plan.get("atmosphere", "none")
    camera = plan["camera"]
    scene = background.copy()
    # Move the distant background less than foreground cutouts during a pan.
    if preset != "none" and camera in ("pan-left","pan-right"):
        shift = .5+(ease-.5)*(.7 if camera=="pan-right" else -.7)
        bw,bh=round(w*1.05),round(h*1.05)
        bg=background.resize((bw,bh),Image.Resampling.BILINEAR)
        left=round((bw-w)*shift)
        scene=bg.crop((left,(bh-h)//2,left+w,(bh-h)//2+h))
    for index,(layer, base, speaking, blinking) in enumerate(sprites):
        source = speaking if speaking is not None and mouth_active(plan,layer,frame,audio) else base
        # The matching closed-eye sprite is briefly shown between speech frames.
        if source is base and blinking is not None and layer.get("blink")=="sprite" and (frame+index*19+fps*2)%(fps*5) in (0,1):
            source=blinking
        motion = layer["motion"]
        scale = 1 + (.009 * math.sin(frame/fps*2.5) if motion == "breathe" else 0)
        drift = ((ease - .5) * .13 if motion == "slide-right" else
                 (.5 - ease) * .13 if motion == "slide-left" else 0)
        height = max(1, round(layer["height"] * h * scale))
        width = max(1, round(height * source.width / source.height))
        resized = source.resize((width, height), Image.Resampling.LANCZOS)
        x = round((layer["x"]+drift)*w-width/2)
        y = round(layer["bottom"]*h-height)
        if preset != "none" and .65<=layer["bottom"]<=1.02 and layer["height"]<=1:
            shadow=Image.new("RGBA",(w,h))
            radius=max(10,width*.33)
            foot=round(layer["bottom"]*h)
            ImageDraw.Draw(shadow).ellipse((x+width/2-radius,foot-5,x+width/2+radius,foot+8),fill=(0,0,0,75))
            scene=Image.alpha_composite(scene,shadow.filter(ImageFilter.GaussianBlur(5)))
        scene.alpha_composite(resized, (x, y))
    camera = plan["camera"]
    if camera != "static":
        zoom = (1.04+.10*ease if camera == "slow-push" else
                1.14-.10*ease if camera == "slow-pull" else 1.12)
        cw, ch = round(w/zoom), round(h/zoom)
        pan = ease if camera == "pan-right" else 1-ease if camera == "pan-left" else .5
        left = round((w-cw)*pan)
        top = (h-ch)//2
        scene = scene.crop((left,top,left+cw,top+ch)).resize((w,h), Image.Resampling.BICUBIC)
    return atmosphere(scene,preset,frame/fps).convert("RGB")


def main():
    if len(sys.argv)==3 and sys.argv[1]=="validate-sprite":
        sprite(sys.argv[2])
        return
    with open(sys.argv[1], encoding="utf-8") as file:
        plan = json.load(file)
    w, h = plan["width"], plan["height"]
    bg = ImageOps.fit(load(plan["background"]), (w,h), method=Image.Resampling.LANCZOS)
    sprites = [(layer, sprite(layer["file"]), sprite(layer["speakingFile"]) if layer.get("speakingFile") else None, sprite(layer["blinkingFile"]) if layer.get("blinkingFile") else None) for layer in plan["layers"]]
    audio = None
    if plan.get("audio"):
        with wave.open(plan["audio"]["file"],"rb") as wav:
            if wav.getnchannels()!=1 or wav.getsampwidth()!=2 or wav.getnframes()>wav.getframerate()*60:
                raise ValueError("Use the approved standardized mono PCM voice recording")
            samples=array.array("h",wav.readframes(wav.getnframes()))
            if sys.byteorder!="little":
                samples.byteswap()
            audio=(samples,wav.getframerate(),plan["audio"]["segments"])
    if sys.argv[2] == "preview":
        render(plan, 0, bg, sprites).save(sys.argv[3], "PNG")
    elif sys.argv[2] == "frames":
        for frame in range(plan["durationSeconds"]*plan["fps"]):
            sys.stdout.buffer.write(render(plan, frame, bg, sprites,audio).tobytes())
    else:
        raise ValueError("Unknown rendering mode")


if __name__ == "__main__":
    main()
