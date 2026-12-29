"""Synthetic CPU-only performance benchmark. Not an editorial quality test."""
import argparse
import json
import subprocess
import tempfile
import time
from pathlib import Path
from PIL import Image, ImageDraw

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("--duration",type=int,choices=[60,300,900],default=60)
parser.add_argument("--portrait",action="store_true")
args=parser.parse_args()
width,height=(540,960) if args.portrait else (960,540)
start=time.monotonic()
with tempfile.TemporaryDirectory(prefix="creator-bench-") as scratch:
    root=Path(scratch)
    bg=Image.new("RGB",(width,height),(20,27,45))
    d=ImageDraw.Draw(bg)
    d.rectangle((0,height*.7,width,height),fill=(63,62,70))
    d.rectangle((width*.65,height*.18,width*.85,height*.67),fill=(105,91,54))
    bg.save(root/"background.png")
    sprite=Image.new("RGBA",(180,320))
    d=ImageDraw.Draw(sprite)
    d.ellipse((65,12,115,67),fill=(167,112,78,255))
    d.rectangle((45,68,135,230),fill=(45,63,100,255))
    d.rectangle((47,230,86,310),fill=(31,35,40,255))
    d.rectangle((93,230,132,310),fill=(31,35,40,255))
    sprite.save(root/"sprite.png")
    paths=[]
    for i in range(args.duration//5):
        target=root/f"shot-{i:03d}.mp4"
        plan={"background":str(root/"background.png"),"layers":[{"file":str(root/"sprite.png"),"characterId":"C1","motion":"breathe","x":.47,"bottom":.93,"height":.66}],
              "width":width,"height":height,"fps":24,"durationSeconds":5,"camera":["slow-push","pan-right","static"][i%3],
              "atmosphere":["fog","rain","dust","night","uneasy-light","none"][i%6]}
        manifest=root/"plan.json";manifest.write_text(json.dumps(plan))
        compositor=subprocess.Popen(["python3",str(Path(__file__).with_name("render.py")),str(manifest),"frames",str(target)],stdout=subprocess.PIPE)
        try:
            subprocess.run(["ffmpeg","-v","error","-xerror","-y","-f","rawvideo","-pixel_format","rgb24","-video_size",f"{width}x{height}","-framerate","24","-i","pipe:0","-an","-c:v","libx264","-threads","2","-preset","fast","-crf","20","-pix_fmt","yuv420p",str(target)],stdin=compositor.stdout,check=True,timeout=300)
        finally:
            compositor.stdout.close()
            try: code=compositor.wait(timeout=10)
            except subprocess.TimeoutExpired:
                compositor.kill();compositor.wait();raise
        if code: raise RuntimeError("Compositor failed")
        paths.append(target)
    listing=root/"concat.txt";listing.write_text("".join(f"file '{p.name}'\n" for p in paths))
    output=root/"benchmark.mp4"
    subprocess.run(["ffmpeg","-v","error","-xerror","-y","-f","concat","-safe","1","-i",str(listing),"-c","copy",str(output)],check=True,timeout=120)
    result=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration:stream=codec_name,width,height,r_frame_rate","-of","json",str(output)]))
    actual=float(result["format"]["duration"])
    if abs(actual-args.duration)>.1: raise RuntimeError(f"Duration mismatch: {actual}")
    wall=time.monotonic()-start
    print(json.dumps({"synthetic":True,"seconds":actual,"wallSeconds":round(wall,2),"realtimeFactor":round(wall/actual,2),"shots":len(paths),"bytes":output.stat().st_size,"probe":result},indent=2))
