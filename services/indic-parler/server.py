"""Local single-inference Hindi narration; no cloud synthesis endpoint."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
import threading
import traceback

MODEL = "ai4bharat/indic-parler-tts"
SPEAKERS = {"parler-rohit":"Rohit", "parler-divya":"Divya", "parler-aman":"Aman", "parler-rani":"Rani"}
EMOTIONS = {
    "neutral":"natural conversational and moderately expressive",
    "suspense":"restrained and tense, with deliberate dramatic pauses",
    "fear":"anxious and frightened, with nervous but intelligible delivery",
    "anger":"firm and intensely expressive, with controlled anger",
    "sadness":"subdued and sorrowful, with gentle emphasis",
    "calm":"calm, warm and reassuring",
    "excited":"energetic and highly expressive",
}
PACES = {"slow":"slow", "normal":"moderate", "fast":"fast"}
LOCK = threading.Lock()
STATE = {"status":"loading", "detail":"Loading local Hindi model; first download can take time."}
loaded = None


def load_model():
    global loaded
    try:
        import torch
        from parler_tts import ParlerTTSForConditionalGeneration
        from transformers import AutoTokenizer
        torch.set_num_threads(max(1,min(6,int(os.environ.get("PARLER_THREADS","4")))))
        model = ParlerTTSForConditionalGeneration.from_pretrained(MODEL, torch_dtype=torch.float32).to("cpu").eval()
        tokenizer = AutoTokenizer.from_pretrained(MODEL)
        desc = AutoTokenizer.from_pretrained(model.config.text_encoder._name_or_path)
        loaded = (model, tokenizer, desc)
        STATE.update(status="healthy", detail="Local CPU Hindi descriptive speech model loaded")
    except Exception:
        traceback.print_exc()
        STATE.update(status="unhealthy", detail="Model failed to load; inspect service logs and download access.")


class Handler(BaseHTTPRequestHandler):
    def send(self, value, status=200, mime="application/json"):
        data = json.dumps(value).encode() if mime == "application/json" else value
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path != "/health":
            return self.send({"error":"Not found"}, 404)
        self.send({**STATE,"model":MODEL,"language":"hi-IN","voices":list(SPEAKERS),"busy":LOCK.locked()})

    def do_POST(self):
        if self.path != "/synthesize":
            return self.send({"error":"Not found"}, 404)
        try:
            size = int(self.headers.get("Content-Length","0"))
            if not 1 <= size <= 16000:
                raise ValueError()
            body = json.loads(self.rfile.read(size))
            text = body["text"].strip()
            voice, emotion, pace = (body[k] for k in ("voice","emotion","pace"))
            if not 1 <= len(text) <= 600 or voice not in SPEAKERS or emotion not in EMOTIONS or pace not in PACES:
                raise ValueError()
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.send({"error":"Invalid Hindi speech input"}, 400)
        if loaded is None or STATE["status"] != "healthy":
            return self.send({"error":STATE["detail"]}, 503)
        if not LOCK.acquire(blocking=False):
            return self.send({"error":"CPU voice engine already recording"}, 409)
        try:
            import torch
            import soundfile
            import numpy as np
            model, tokenizer, desc = loaded
            # Hindi speech is supplied verbatim; speaking style is a separate description.
            caption = f"{SPEAKERS[voice]} speaks in Hindi in a {EMOTIONS[emotion]} tone, with a {PACES[pace]} speaking rate. The recording is clear and close with no background noise."
            d = desc(caption, return_tensors="pt")
            p = tokenizer(text, return_tensors="pt")
            with torch.inference_mode():
                output = model.generate(input_ids=d.input_ids,attention_mask=d.attention_mask,prompt_input_ids=p.input_ids,prompt_attention_mask=p.attention_mask,max_new_tokens=2200)
            wave = output.cpu().numpy().squeeze()
            rate = model.config.sampling_rate
            if wave.ndim != 1 or not np.isfinite(wave).all() or not rate//4 <= len(wave) <= rate*60:
                raise ValueError("Invalid generated waveform")
            buffer = io.BytesIO()
            soundfile.write(buffer,wave,rate,format="WAV",subtype="PCM_16")
            self.send(buffer.getvalue(),mime="audio/wav")
        except Exception:
            traceback.print_exc()
            self.send({"error":"Hindi synthesis failed; inspect local voice service logs"},500)
        finally:
            LOCK.release()


if __name__ == "__main__":
    threading.Thread(target=load_model,daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0",5002),Handler).serve_forever()
