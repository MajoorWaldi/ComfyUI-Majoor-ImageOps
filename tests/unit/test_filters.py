import pytest
import torch

from nodes.core.filters import FFT_RADIUS, aperture_kernel, blur, convolve, gaussian_blur
from nodes.core.geometry import crop_box
from nodes.core.sampling import resize_image


@pytest.mark.parametrize("kind", ["gaussian", "box"])
def test_blur_keeps_a_flat_image(kind):
    image = torch.full((1, 24, 24, 3), 0.4)
    assert torch.allclose(blur(image, 5, 0.0, kind, [0]), image, atol=1e-5)


def test_gaussian_keeps_energy():
    image = torch.zeros(1, 41, 41, 1)
    image[0, 20, 20] = 1.0
    out = gaussian_blur(image, 9)
    assert float(out.sum()) == pytest.approx(1.0, abs=1e-4) and float(out.max()) < 0.1


def test_fft_and_direct_convolution_agree():
    image, kernel = torch.rand(1, 40, 40, 3), aperture_kernel(FFT_RADIUS, 6)
    larger = torch.nn.functional.pad(kernel, (1, 1, 1, 1))
    assert torch.allclose(convolve(image, kernel), convolve(image, larger), atol=1e-4)


def test_resize_does_not_bleed_transparent_color():
    image = torch.tensor([[[[1.0, 0.0, 0.0, 1.0], [0.0, 1.0, 0.0, 0.0]]]])
    out = resize_image(image, 4, 1)
    assert torch.allclose(out[0, 0, 1, :2], torch.tensor([1.0, 0.0]), atol=1e-4)


def test_crop_box_keeps_the_ratio_inside_the_frame():
    assert crop_box(1920, 1080, 1.0, 0.5, 0.5, 1.0) == (420, 0, 1080, 1080)
    assert crop_box(1920, 1080, 1.0, 0.0, 0.0, 0.5) == (0, 0, 540, 540)
