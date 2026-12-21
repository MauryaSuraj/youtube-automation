"""CPU-only, private Docker network voice synthesis. Requires an approved local model."""
import io
import json
import os
import wave
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
from piper import PiperVoice

model = Path(os.environ.get("PIPER_MODEL", "/voices/hindi.onnx"))
config = json.loads(Path(str(model) + ".json").read_text())
language = config.get("language", {}).get("code", "")
if language.replace("_", "-").lower() not in ("hi-in", "hi"):
    raise RuntimeError("A Hindi-compatible Piper model is required")
voice = PiperVoice.load(str(model), use_cuda=False)

class Handler(BaseHTTPRequestHandler):
    def reply(self, status, mime, body):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self.reply(200, "application/json", json.dumps({"language": language, "model": model.name}).encode())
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
            text = json.loads(self.rfile.read(size)).get("text")
            if not isinstance(text, str) or not 0 < len(text.strip()) <= 4000:
                raise ValueError("Invalid narration length")
        except (ValueError, TypeError, AttributeError):
            self.reply(400, "text/plain", b"Invalid narration")
            return
        try:
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                voice.synthesize_wav(text, wav)
            self.reply(200, "audio/wav", output.getvalue())
        except Exception:
            self.reply(500, "text/plain", b"Synthesis failed")

HTTPServer(("0.0.0.0", 5000), Handler).serve_forever()
