"""HTTP state/timeout regression tests; no downloaded model or PyTorch required."""
import contextlib
import json
import sys
import threading
import time
import types
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

import server


class VoiceServiceTest(unittest.TestCase):
    def setUp(self):
        self.old_loaded = server.loaded
        self.old_state = dict(server.STATE)
        server.loaded = None
        server.STATE.update(status="loading", detail="Loading test model")
        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.httpd.server_port}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()
        server.loaded = self.old_loaded
        server.STATE.update(self.old_state)

    def health(self):
        with urlopen(self.url + "/health", timeout=2) as response:
            return json.load(response)

    def record(self):
        body = json.dumps({"text":"कौन है?", "voice":"parler-rohit", "emotion":"fear", "pace":"slow"}).encode()
        return urlopen(Request(self.url+"/synthesize", data=body, headers={"Content-Type":"application/json"}), timeout=2)

    def test_loading_then_busy_is_responsive(self):
        self.assertEqual(self.health()["status"], "loading")
        with self.assertRaises(HTTPError) as error:
            self.record()
        self.assertEqual(error.exception.code, 503)
        server.loaded = object()
        server.STATE.update(status="healthy")
        with server.LOCK:
            self.assertTrue(self.health()["busy"])
            with self.assertRaises(HTTPError) as error:
                self.record()
            self.assertEqual(error.exception.code, 409)
        self.assertFalse(self.health()["busy"])

    def test_time_limit_rejects_partial_result_and_releases_lock(self):
        class SlowModel:
            def generate(self, **kwargs):
                self.kwargs = kwargs
                time.sleep(0.03)
                return object()  # No audio should be decoded from a timed-out generation.

        model = SlowModel()
        tokenizer = lambda *args, **kwargs: types.SimpleNamespace(input_ids=None, attention_mask=None)
        server.loaded = (model, tokenizer, tokenizer)
        server.STATE.update(status="healthy")
        with patch.dict(sys.modules, {
            "torch": types.SimpleNamespace(inference_mode=contextlib.nullcontext),
            "soundfile": types.SimpleNamespace(),
            "numpy": types.SimpleNamespace(),
        }), patch.object(server, "GENERATION_BUDGET", 0.01):
            with self.assertRaises(HTTPError) as error:
                self.record()
            self.assertEqual(error.exception.code, 504)
            self.assertEqual(model.kwargs["max_time"], 0.01)
        self.assertTrue(server.LOCK.acquire(timeout=1))
        server.LOCK.release()
        self.assertFalse(self.health()["busy"])


if __name__ == "__main__":
    unittest.main()
