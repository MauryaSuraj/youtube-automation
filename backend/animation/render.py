"""CPU 2D cutout compositor. Only called with server-validated local image paths."""
import json
import math
import sys
import wave
import array
from PIL import Image, ImageChops, ImageOps, ImageFilter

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


def render(plan, frame, background, sprites, audio=None):
    w, h = plan["width"], plan["height"]
    fps = plan["fps"]
    total = plan["durationSeconds"] * fps
    t = frame / max(1, total - 1)
    ease = t*t*(3-2*t)
    scene = background.copy()
    for layer, base, speaking in sprites:
        source = speaking if speaking is not None and mouth_active(plan,layer,frame,audio) else base
        motion = layer["motion"]
        scale = 1 + (.009 * math.sin(frame/fps*2.5) if motion == "breathe" else 0)
        drift = ((ease - .5) * .13 if motion == "slide-right" else
                 (.5 - ease) * .13 if motion == "slide-left" else 0)
        height = max(1, round(layer["height"] * h * scale))
        width = max(1, round(height * source.width / source.height))
        resized = source.resize((width, height), Image.Resampling.LANCZOS)
        x = round((layer["x"]+drift)*w-width/2)
        y = round(layer["bottom"]*h-height)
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
    return scene.convert("RGB")


def main():
    if len(sys.argv)==3 and sys.argv[1]=="validate-sprite":
        sprite(sys.argv[2])
        return
    with open(sys.argv[1], encoding="utf-8") as file:
        plan = json.load(file)
    w, h = plan["width"], plan["height"]
    bg = ImageOps.fit(load(plan["background"]), (w,h), method=Image.Resampling.LANCZOS)
    sprites = [(layer, sprite(layer["file"]), sprite(layer["speakingFile"]) if layer.get("speakingFile") else None) for layer in plan["layers"]]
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
