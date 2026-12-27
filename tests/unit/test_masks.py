import torch

from nodes.core.masks import apply_mask_mix, output_mask, prepare_mask


def test_prepare_mask_fits_clamps_and_cycles():
    mask = prepare_mask(torch.tensor([[-1.0, 2.0]]), 3, 1, 2)
    assert mask.tolist() == [[[0.0, 1.0]]] * 3
    assert prepare_mask(None, 3, 1, 2) is None
    assert prepare_mask(torch.rand(2, 4, 4), 5, 8, 8).shape == (5, 8, 8)


def test_prepare_mask_inverts_per_frame():
    mask = prepare_mask(torch.zeros(2, 1, 1), 2, 1, 1, [False, True])
    assert mask.flatten().tolist() == [0.0, 1.0]


def test_mask_output_falls_back_to_the_image_alpha():
    image = torch.rand(1, 2, 2, 4)
    assert torch.equal(output_mask(None, image), image[..., 3])
    assert torch.equal(output_mask(None, image[..., :3]), torch.ones(1, 2, 2))


def test_apply_mask_mix():
    source, processed = torch.zeros(1, 1, 2, 3), torch.ones(1, 1, 2, 3)
    mask = torch.tensor([[[0.0, 1.0]]])
    assert apply_mask_mix(source, processed, mask)[0, 0, :, 0].tolist() == [0.0, 1.0]
    assert torch.equal(apply_mask_mix(source, processed, None, 0.5), torch.full_like(source, 0.5))
    assert torch.equal(apply_mask_mix(source, processed, mask, 0.0), source)
