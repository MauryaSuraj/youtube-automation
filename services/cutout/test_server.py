"""Deterministic segmentation contract tests: no pretrained weights required."""
import io
import unittest
from types import SimpleNamespace

import numpy as np
from PIL import Image, ImageDraw

from server import BadImage, decode, segment, refine_matte


class FakeSession:
    def __init__(self, prediction):
        self.prediction = prediction

    def get_inputs(self):
        return [SimpleNamespace(name="input")]

    def run(self, outputs, inputs):
        tensor = inputs["input"]
        assert tensor.shape == (1, 3, 320, 320)
        assert tensor.dtype == np.float32
        assert np.isfinite(tensor).all()
        return [self.prediction[None, None]]


class CutoutTests(unittest.TestCase):
    def setUp(self):
        self.image = Image.new("RGBA", (160, 240), (99, 55, 20, 255))
        ImageDraw.Draw(self.image).rectangle((40, 40, 120, 200), fill=(20, 100, 165, 255))
        self.mask = np.zeros((320, 320), dtype=np.float32)
        self.mask[54:266, 80:240] = 1

    def test_preserves_canvas_and_real_alpha(self):
        output = segment(self.image, FakeSession(self.mask))
        self.assertEqual(output.size, self.image.size)
        self.assertEqual(output.getpixel((0, 0))[3], 0)
        self.assertEqual(output.getpixel((80, 120)), self.image.getpixel((80, 120)))

    def test_existing_transparency_not_restored(self):
        self.image.putpixel((80, 120), (0, 0, 0, 0))
        output = segment(self.image, FakeSession(self.mask))
        self.assertEqual(output.getpixel((80, 120))[3], 0)

    def test_blank_and_clipped_predictions_rejected(self):
        with self.assertRaises(BadImage):
            segment(self.image, FakeSession(np.zeros_like(self.mask)))
        self.mask[266:,80:240] = 1
        with self.assertRaises(BadImage):
            segment(self.image, FakeSession(self.mask))
        with self.assertRaises(BadImage):
            segment(Image.new("RGBA", self.image.size, "white"), FakeSession(self.mask))

    def test_matte_refinement_removes_low_confidence_noise_without_recoloring_core(self):
        image = Image.new("RGBA", (32, 32), (50, 235, 245, 255))
        ImageDraw.Draw(image).rectangle((8, 8, 23, 23), fill=(20, 80, 150, 255))
        alpha = Image.new("L", image.size, 8)
        ImageDraw.Draw(alpha).rectangle((7, 7, 24, 24), fill=100)
        ImageDraw.Draw(alpha).rectangle((8, 8, 23, 23), fill=250)
        output = refine_matte(image, alpha)
        self.assertEqual(output.getpixel((0, 0))[3], 0)
        self.assertEqual(output.getpixel((15, 15)), (20, 80, 150, 255))
        self.assertLess(output.getpixel((7, 15))[1], image.getpixel((7, 15))[1])
        self.assertTrue(0 < output.getpixel((7, 15))[3] < 255)

    def test_invalid_image_rejected(self):
        with self.assertRaises(BadImage):
            decode(b"not an image")
        output = io.BytesIO()
        self.image.save(output, "PNG")
        self.assertEqual(decode(output.getvalue()).size, self.image.size)


if __name__ == "__main__":
    unittest.main()
