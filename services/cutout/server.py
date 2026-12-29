"""Private CPU-only salient foreground extraction for 2D character layers.

U2-Net ONNX weights and normalization follow the upstream rembg U2-Net session.
No user image is sent to an external service.
"""
import hashlib
import io
import json
import os
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageFilter, UnidentifiedImageError

MODELS = {
    "u2net": ("60024c5c889badc19c04ad937298a77b", 200 * 1024 * 1024),
    "u2netp": ("8e83ca70e441ab06c318d82300c84806", 8 * 1024 * 1024),
}
MODEL = os.environ.get("CUTOUT_MODEL", "u2net")
if MODEL not in MODELS:
    raise ValueError("CUTOUT_MODEL must be u2net or u2netp")
ROOT = Path(os.environ.get("CUTOUT_MODEL_DIR", "/models"))
THREADS = max(1, min(4, int(os.environ.get("CUTOUT_CPU_THREADS", "2"))))
MAX_BYTES = 10 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 4096 * 4096
LOCK = threading.Lock()
SESSION = None


class BadImage(ValueError):
    """Input or output did not produce a valid cutout."""


def checksum(path):
    digest = hashlib.md5()  # upstream published checksum, not authentication
    with open(path, "rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_model():
    ROOT.mkdir(parents=True, exist_ok=True)
    expected, max_size = MODELS[MODEL]
    destination = ROOT / (MODEL + ".onnx")
    if destination.is_file() and destination.stat().st_size <= max_size and checksum(destination) == expected:
        return destination
    temp = destination.with_suffix(".part")
    url = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/" + MODEL + ".onnx"
    print(f"Downloading {MODEL} model to persistent local cache", flush=True)
    deadline = time.monotonic() + 540
    try:
        with urllib.request.urlopen(url, timeout=30) as response, open(temp, "wb") as file:
            size = 0
            for chunk in iter(lambda: response.read(1024 * 1024), b""):
                size += len(chunk)
                if size > max_size or time.monotonic() > deadline:
                    raise RuntimeError("Model download exceeded size/time limit")
                file.write(chunk)
        if checksum(temp) != expected:
            raise RuntimeError("Downloaded model checksum did not match upstream")
        temp.replace(destination)
    finally:
        temp.unlink(missing_ok=True)
    print(f"Model cached: {MODEL}", flush=True)
    return destination


def get_session():
    global SESSION
    if SESSION is None:
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = THREADS
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        SESSION = ort.InferenceSession(str(download_model()), sess_options=options, providers=["CPUExecutionProvider"])
        print(f"CPU cutout model ready: {MODEL}", flush=True)
    return SESSION


def decode(body):
    try:
        with Image.open(io.BytesIO(body)) as image:
            if image.format not in ("PNG", "JPEG") or not all(16 <= v <= 4096 for v in image.size):
                raise BadImage("Use a PNG or JPEG between 16 and 4096 pixels.")
            return image.convert("RGBA")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise BadImage("Cannot decode the reference image.") from error


def refine_matte(image, predicted):
    """Suppress low-confidence background leakage and gently decontaminate
    partially transparent edges using nearby opaque subject colors.
    Do not recolor opaque blue/green clothing or restore original alpha.
    Keep the canvas and the model's main silhouette unchanged."""
    alpha = predicted.point(lambda a: max(0, min(255, round((a - 24) * 255 / (232 - 24)))))
    result = image.copy()
    if image.width * image.height <= 2048 * 2048:
        core = alpha.point(lambda a: 255 if a == 255 else 0)
        core = ImageChops.multiply(core, image.getchannel("A"))
        weight = np.asarray(core.filter(ImageFilter.GaussianBlur(2)), dtype=np.float32)
        matte = np.asarray(alpha, dtype=np.float32)
        edge = (matte > 0) & (matte < 255) & (weight >= 8)
        if edge.any():
            fraction = (1 - matte[edge] / 255) * .85
            channels = []
            for channel in image.convert("RGB").split():
                pixels = np.array(channel)
                nearby = np.asarray(ImageChops.multiply(channel, core).filter(ImageFilter.GaussianBlur(2)), dtype=np.float32)
                foreground = np.clip(nearby[edge] * 255 / weight[edge], 0, 255)
                pixels[edge] = np.rint(pixels[edge] * (1 - fraction) + foreground * fraction).astype(np.uint8)
                channels.append(Image.fromarray(pixels))
            result = Image.merge("RGB", channels).convert("RGBA")
    alpha = ImageChops.multiply(alpha, image.getchannel("A"))
    result.putalpha(alpha)
    return result

def segment(image, session):
    # Normalize RGB to the model's 320x320 ImageNet-normalized tensor.
    sample = np.asarray(image.convert("RGB").resize((320, 320), Image.Resampling.LANCZOS), dtype=np.float32)
    if float(sample.max()) <= 0 or float(sample.std(axis=(0, 1)).max()) < 1:
        raise BadImage("The image is blank or uniform; use a visible character.")
    sample /= sample.max()
    sample = (sample - np.array([.485, .456, .406], dtype=np.float32)) / np.array([.229, .224, .225], dtype=np.float32)
    tensor = np.ascontiguousarray(sample.transpose(2, 0, 1)[None, :, :, :])
    prediction = session.run(None, {session.get_inputs()[0].name: tensor})[0][0, 0]
    if prediction.ndim != 2 or not np.isfinite(prediction).all():
        raise BadImage("AI did not find a usable foreground.")
    low, high = float(prediction.min()), float(prediction.max())
    if high - low < .10 or high < .40:
        raise BadImage("AI could not confidently separate a subject from this background.")
    mask = np.clip((prediction - low) / (high - low) * 255, 0, 255).astype(np.uint8)
    alpha = Image.fromarray(mask).resize(image.size, Image.Resampling.LANCZOS)
    result = refine_matte(image, alpha)
    alpha = result.getchannel("A")
    # Use the same visibility bounds as the compositor; also require a substantial opaque core.
    histogram = alpha.histogram()
    pixels = image.width * image.height
    if not .04 <= sum(histogram[32:]) / pixels <= .92 or sum(histogram[224:]) / pixels < .025:
        raise BadImage("AI did not find a sufficiently isolated character.")
    box = alpha.point(lambda v: 255 if v >= 128 else 0).getbbox()
    if not box or box[0] == 0 or box[1] == 0 or box[2] == image.width or box[3] == image.height:
        raise BadImage("The foreground is clipped by an image edge. Regenerate with space around the full body.")
    return result


class Handler(BaseHTTPRequestHandler):
    # Limit read time for malformed/stalled private requests.
    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def reply(self, status, body, content_type="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/health":
            self.reply(404, {"error": "Not found"})
            return
        self.reply(200, {"status": "ready", "model": MODEL, "modelLoaded": SESSION is not None, "busy": LOCK.locked(), "device": "cpu"})

    def do_POST(self):
        if self.path != "/segment":
            self.reply(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            length = -1
        if length <= 0 or length > MAX_BYTES:
            self.reply(413, {"error": "Upload an image under 10 MB."})
            return
        if not LOCK.acquire(blocking=False):
            self.reply(409, {"error": "Cutout service is busy; wait for the current reference."})
            return
        try:
            body = self.rfile.read(length)
            if len(body) != length:
                raise BadImage("Incomplete image upload.")
            image = decode(body)
            result = segment(image, get_session())
            output = io.BytesIO()
            result.save(output, "PNG")
            if output.tell() > MAX_BYTES:
                raise BadImage("Prepared PNG exceeds 10 MB; resize the source image.")
            self.reply(200, output.getvalue(), "image/png")
        except BadImage as error:
            self.reply(422, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            print(f"Cutout failed: {type(error).__name__}: {error}", flush=True)
            try:
                self.reply(503, {"error": "Local cutout model failed to load or run. Check cutout service logs."})
            except (BrokenPipeError, ConnectionResetError):
                pass
        finally:
            LOCK.release()


if __name__ == "__main__":
    print(f"CPU cutout service listening; {MODEL} weights load on first request", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 5003), Handler).serve_forever()
