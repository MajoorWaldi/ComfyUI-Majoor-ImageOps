from __future__ import annotations

from comfy_api.latest import ComfyAPISync

api = ComfyAPISync()


class ImageOpsProgress:
    def __init__(self, total: int):
        self.total = max(1, total)
        self.current = 0
        self._send()

    def _send(self):
        try:
            api.execution.set_progress(self.current, self.total)
        except ValueError:  # no node is executing (direct calls outside a graph run)
            pass

    def update(self, value: int = 1):
        self.current += value
        self._send()


def start_progress(total: int) -> ImageOpsProgress:
    return ImageOpsProgress(total)
