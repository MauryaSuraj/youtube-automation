"""CPU 2D cutout compositor. Only called with server-validated local image paths."""
import json
import math
import sys
import wave
import array
import random
from functools import lru_cache
from PIL import Image, ImageChops, ImageOps, ImageFilter, ImageDraw, ImageStat

Image.MAX_IMAGE_PIXELS = 4096 * 4096


def load(path):
    with Image.open(path) as image:
        if max(image.size) > 4096:
            raise ValueError("Image exceeds 4096 pixels")
        return image.convert("RGBA")


def plain_background_alpha(image):
    """Conservative solid light studio backgrounds, never arbitrary scenery.
    Match a dominant border color and erase only its connected exterior."""
    w, h = image.size
    if w * h > 2048 * 2048:
        raise ValueError("Flat-background preparation supports up to 2048×2048 pixels; resize or upload a transparent cutout.")
    rgb = image.convert("RGB")
    patch = max(2, min(w,h)//20)
    corners = [(0,0,patch,patch), (w-patch,0,w,patch),
               (0,h-patch,patch,h), (w-patch,h-patch,w,h)]
    color = tuple(int(c) for c in ImageStat.Stat(rgb.crop(corners[0])).median)
    if min(color) < 155 or max(color)-min(color) > 26:
        raise ValueError("Background is neither a green screen nor a plain light neutral studio color.")
    dr,dg,db = ImageChops.difference(rgb, Image.new("RGB",rgb.size,color)).split()
    candidate = ImageChops.lighter(ImageChops.lighter(dr,dg),db).point(lambda v: 255 if v <= 18 else 0)
    # A full perimeter and all four corner patches must match. A room,
    # gradient, cropped portrait, or subject at an edge is not a studio matte.
    border = max(1,min(w,h)//50)
    edges = [(0,0,w,border),(0,h-border,w,h),(0,0,border,h),(w-border,0,w,h)]
    for region in corners+edges:
        part = candidate.crop(region)
        if part.histogram()[255] < .97 * part.width * part.height:
            raise ValueError("Background has texture, shadows or foreground at the edges; use an isolated cutout.")
    seed = next(((x,0) for x in range(w) if candidate.getpixel((x,0)) == 255),None)
    if seed is None:
        raise ValueError("No connected exterior background found.")
    ImageDraw.floodfill(candidate,seed,128,thresh=0)
    # Retain disconnected light-colored details in clothing, eyes, etc.
    for region in corners+edges:
        part = candidate.crop(region)
        if part.histogram()[128] < .95 * part.width * part.height:
            raise ValueError("Background is not one continuous exterior; upload a transparent cutout.")
    alpha = candidate.point(lambda v: 0 if v==128 else 255)
    box = alpha.getbbox()
    if not box or box[0]==0 or box[1]==0 or box[2]==w or box[3]==h:
        raise ValueError("Subject is empty or touches the image edge; keep the whole body visible.")
    return alpha.filter(ImageFilter.GaussianBlur(.5))


def isolated_canvas(image, allow_plain=False):
    r, g, b, a = image.split()
    # Preserve existing transparent PNGs. Keep the original canvas for variants.
    if a.getextrema()[0] == 255:
        green = ImageChops.subtract(g, ImageChops.lighter(r, b))
        mask = green.point(lambda v: 255 if v >= 55 else 0)
        w, h = image.size
        if sum(mask.getpixel(p) > 0 for p in [(0, 0), (w-1, 0), (0, h-1), (w-1, h-1)]) >= 3:
            a = ImageChops.invert(mask).filter(ImageFilter.GaussianBlur(.5))
        elif allow_plain:
            a = plain_background_alpha(image)
        else:
            raise ValueError("Character needs transparent PNG or solid green-screen background; prepare or upload a cutout.")
        image.putalpha(a)
    # Fail rather than silently output a blank sprite or an opaque rectangle.
    histogram = a.histogram()
    visible = sum(histogram[32:]) / (image.width * image.height)
    if not .04 <= visible <= .92:
        raise ValueError("Cutout alpha invalid: use a full-body subject with an isolated background.")
    box = a.point(lambda v: 255 if v > 24 else 0).getbbox()
    if box is None:
        raise ValueError("No visible character after background preparation.")
    return image, box


def require_sprite_margins(image):
    # Reject obvious clipped silhouettes, not a substitute for a full-body pose
    # review. A model may still isolate a portrait or an unwanted object.
    alpha = image.getchannel("A")
    box = alpha.point(lambda v: 255 if v >= 128 else 0).getbbox()
    if not box or box[0] == 0 or box[1] == 0 or box[2] == image.width or box[3] == image.height:
        raise ValueError("Character touches an image edge. Regenerate with the entire body and visible space around it.")


def sprite(path, anchor=None, return_anchor=False):
    image, box = isolated_canvas(load(path))
    if anchor:
        source_size, base_box = anchor
        if image.size != source_size:
            raise ValueError("Mouth/blink sprite must share the approved base pose canvas dimensions.")
        # A fixed base crop prevents re-scaling or jumping whenever eyes/mouth change.
        bw,bh=base_box[2]-base_box[0],base_box[3]-base_box[1]
        if any(abs(a-b)>max(4,(bw if i%2==0 else bh)*.08) for i,(a,b) in enumerate(zip(box,base_box))):
            raise ValueError("Mouth/blink sprite silhouette differs from base pose; align the cutout and review again.")
        box=base_box
    result=image.crop(box)
    return (result,(image.size,box)) if return_anchor else result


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
    # The short preceding audio window reduces single-frame flicker; no fixed
    # every-six-frame mouth cycle and no invented phoneme classification.
    prior=samples[max(0,start-rate//plan["fps"]):start]
    previous=math.sqrt(sum(v*v for v in prior)/max(1,len(prior)))
    return rms > 440 or (rms > 240 and previous > 600)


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
        if motion in ("lean-in","recoil"):
            # Controlled whole-cutout pose shift with a smooth settle. This
            # is not joint rigging; the approved anatomy stays unchanged.
            direction=1 if layer["x"]<=.5 else -1
            angle=(-direction*4*math.sin(math.pi*t) if motion=="lean-in"
                   else direction*7*(math.sin(math.pi*min(1,t*2.5))**2))
            resized=resized.rotate(angle,resample=Image.Resampling.BICUBIC,expand=True)
            width,height=resized.size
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
    if sys.argv[1] in ("validate-sprite","prepare-sprite","validate-prepared"):
        try:
            if sys.argv[1]=="validate-sprite" and len(sys.argv)==3:
                image,_ = isolated_canvas(load(sys.argv[2]))
                require_sprite_margins(image)
            elif sys.argv[1]=="prepare-sprite" and len(sys.argv)==4:
                image,_ = isolated_canvas(load(sys.argv[2]),allow_plain=True)
                require_sprite_margins(image)
                image.save(sys.argv[3],"PNG")
            elif sys.argv[1]=="validate-prepared" and len(sys.argv)==4:
                image=load(sys.argv[2])
                if image.size != load(sys.argv[3]).size or image.getchannel("A").getextrema()[0]==255:
                    raise ValueError("Prepared image must preserve the canvas and have real transparency.")
                image,_=isolated_canvas(image)
                require_sprite_margins(image)
            else:
                raise ValueError("Invalid cutout command")
        except ValueError as error:
            print("CUTOUT_INVALID: "+str(error),file=sys.stderr)
            sys.exit(2)
        return
    with open(sys.argv[1], encoding="utf-8") as file:
        plan = json.load(file)
    w, h = plan["width"], plan["height"]
    bg = ImageOps.fit(load(plan["background"]), (w,h), method=Image.Resampling.LANCZOS)
    sprites=[]
    for layer in plan["layers"]:
        base,anchor=sprite(layer["file"],return_anchor=True)
        sprites.append((layer,base,sprite(layer["speakingFile"],anchor) if layer.get("speakingFile") else None,sprite(layer["blinkingFile"],anchor) if layer.get("blinkingFile") else None))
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
