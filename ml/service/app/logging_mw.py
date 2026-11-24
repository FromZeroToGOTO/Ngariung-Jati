"""Mencatat setiap request: method, path, status, dan latensi (ms). Isi request tidak dicatat."""

import logging
import time

from fastapi import Request

logger = logging.getLogger("sumping.ai")


async def log_latensi(request: Request, call_next):
    mulai = time.perf_counter()
    response = await call_next(request)
    latensi_ms = (time.perf_counter() - mulai) * 1000
    response.headers["X-Latency-Ms"] = f"{latensi_ms:.1f}"
    logger.info("%s %s -> %s (%.1f ms)", request.method, request.url.path, response.status_code, latensi_ms)
    return response
