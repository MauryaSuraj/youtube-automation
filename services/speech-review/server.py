"""Optional local CPU transcription. First startup downloads the configured model."""
import json
import os
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from faster_whisper import WhisperModel

name = os.environ.get("WHISPER_MODEL", "small")
model = WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=4, download_root="/models")
class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.path == "/health":
            self.reply(200, {"model": name})
        else:
            self.reply(404, {"error": "not found"})
    def do_POST(self):
        if self.path != "/transcribe":
            self.reply(404, {"error": "not found"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            language = self.headers.get("X-Language", "")
            if not 44 < size <= 40*1024*1024 or language not in ("hi","en"):
                raise ValueError()
            raw = self.rfile.read(size)
            if raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
                raise ValueError()
            with tempfile.NamedTemporaryFile(suffix=".wav") as f:
                f.write(raw); f.flush()
                segments, _ = model.transcribe(f.name, language=language, beam_size=3, vad_filter=True, word_timestamps=True)
                segments = list(segments)
                text = " ".join(segment.text.strip() for segment in segments)
                words = [{"word": w.word.strip(), "start": w.start, "end": w.end} for segment in segments for w in (segment.words or []) if w.word.strip() and w.start is not None and w.end is not None]
            self.reply(200, {"text": text, "model": name, "wordTimes": words[:1200]})
        except ValueError:
            self.reply(400, {"error": "invalid audio"})
        except Exception:
            self.reply(500, {"error": "transcription failed"})
HTTPServer(("0.0.0.0",5001),Handler).serve_forever()
