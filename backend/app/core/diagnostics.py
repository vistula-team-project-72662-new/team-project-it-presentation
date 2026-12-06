import logging
import traceback


_logger = logging.getLogger("uvicorn.error")


def log_trace(error: Exception, context: str) -> None:
    frames = "".join(traceback.format_tb(error.__traceback__))
    _logger.error("%s (exception type: %s)\n%s", context, type(error).__name__, frames)
