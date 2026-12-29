"""Private CPU-only Hindi Piper server; one model loaded at a time."""
import io
import json
import os
import wave
import threading
import time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from piper import PiperVoice

root = Path("/voices").resolve()
default_path = Path(os.environ.get("PIPER_MODEL", "/voices/hindi.onnx")).resolve()
known = ("hi_IN-rohan-medium", "hi_IN-pratham-medium", "hi_IN-priyamvada-medium")

def hindi_model(path):
    if path.parent != root or not path.is_file():
        return False
    try:
        config = json.loads(Path(str(path) + ".json").read_text())
        return config.get("language", {}).get("code", "").replace("_", "-").lower() in ("hi-in", "hi")
    except (OSError, ValueError):
        return False

models = {key: root / (key + ".onnx") for key in known if hindi_model(root / (key + ".onnx"))}
if not hindi_model(default_path):
    if models:
        default_path = models.get("hi_IN-rohan-medium", next(iter(models.values())))
    else:
        raise RuntimeError("Install a compatible Hindi Piper model (.onnx and .onnx.json) into /voices")
models["default"] = default_path
loaded = None
loaded_path = None
LOCK = threading.Lock()

def load_voice(key):
    global loaded, loaded_path
    chosen = models[key]
    if loaded_path != chosen:
        loaded = None
        loaded_path = None
        loaded = PiperVoice.load(str(chosen), use_cuda=False)
        loaded_path = chosen
    return loaded

# Fail startup if the default cannot load.
load_voice("default")

class Handler(BaseHTTPRequestHandler):
    def reply(self, status, mime, body):
        try:
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path == "/health":
            self.reply(200, "application/json", json.dumps({"language": "hi-IN", "model": default_path.name, "voices": list(models), "busy": LOCK.locked()}).encode())
        else:
            self.reply(404, "text/plain", b"Not found")

    def do_POST(self):
        if self.path != "/synthesize":
            self.reply(404, "text/plain", b"Not found")
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 32000:
                raise ValueError("Invalid request size")
            data = json.loads(self.rfile.read(size))
            text = data.get("text")
            key = data.get("voice", "default")
            if not isinstance(text, str) or not 0 < len(text.strip()) <= 4000 or not isinstance(key, str) or key not in models:
                raise ValueError("Invalid narration or voice")
        except (ValueError, TypeError, AttributeError):
            self.reply(400, "text/plain", b"Invalid narration or unavailable voice")
            return
        if not LOCK.acquire(blocking=False):
            self.reply(409, "text/plain", b"Voice engine already recording")
            return
        started = time.monotonic()
        print(f"Piper synthesis started: voice={key}, characters={len(text)}", flush=True)
        try:
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                load_voice(key).synthesize_wav(text, wav)
            self.reply(200, "audio/wav", output.getvalue())
        except Exception as error:
            print("Synthesis failed:", type(error).__name__, flush=True)
            self.reply(500, "text/plain", b"Synthesis failed")
        finally:
            print(f"Piper synthesis ended after {time.monotonic()-started:.1f}s", flush=True)
            LOCK.release()

ThreadingHTTPServer(("0.0.0.0", 5000), Handler).serve_forever()
