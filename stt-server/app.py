"""
스튜디오1216 자체 호스팅 STT 서버 (faster-whisper, OpenAI 호환 API)

  POST /v1/audio/transcriptions   (multipart: file, model, language, prompt, response_format, temperature, timestamp_granularities[])
  GET  /v1/models
  GET  /health

이용료 없이 자체 서버(CPU 또는 NVIDIA GPU)에서 Whisper 를 돌린다. 앱은 STT_BASE_URL=http://<호스트>:8000/v1 로 연결한다.
오류는 OpenAI 와 같은 형태 {"error": {"message", "type", "param", "code"}} 로 돌려준다.

환경 변수
  WHISPER_MODEL         large-v3-turbo (기본) · large-v3 · medium · small · base · tiny · 또는 CTranslate2 모델 경로/HF 저장소
  WHISPER_DEVICE        auto (기본) · cpu · cuda
  WHISPER_COMPUTE_TYPE  비우면 cuda=float16, cpu=int8
  WHISPER_BEAM_SIZE     5
  WHISPER_VAD           1 (무음 구간 건너뛰기, 기본 켜짐)
  WHISPER_CONDITION_ON_PREVIOUS_TEXT 1 (0 이면 문장 반복 환각이 줄어듦 — 작은 모델에 권장)
  WHISPER_CPU_THREADS   0 (자동)
  WHISPER_DOWNLOAD_ROOT ./models (모델 캐시 폴더)
  WHISPER_PRELOAD       1 (시작할 때 모델을 미리 불러옴)
  STT_SERVER_API_KEY    설정하면 Authorization: Bearer <키> 를 요구
  STT_SERVER_MAX_MB     200 (업로드 한도)
  STT_SERVER_CONCURRENCY 1 (동시에 처리할 요청 수)
"""

from __future__ import annotations

import hmac
import logging
import math
import os
import tempfile
import threading
import time
from contextlib import asynccontextmanager
from typing import Any, List, Optional

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse
from starlette.concurrency import run_in_threadpool

log = logging.getLogger("stt-server")
logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def _env(name: str, default: str) -> str:
    v = os.environ.get(name, "").strip()
    return v or default


def _env_int(name: str, default: int) -> int:
    try:
        return int(_env(name, str(default)))
    except ValueError:
        return default


def _env_bool(name: str, default: bool) -> bool:
    v = os.environ.get(name, "").strip().lower()
    if not v:
        return default
    return v in ("1", "true", "yes", "on")


MODEL_NAME = _env("WHISPER_MODEL", "large-v3-turbo")
DEVICE_SETTING = _env("WHISPER_DEVICE", "auto").lower()
COMPUTE_SETTING = os.environ.get("WHISPER_COMPUTE_TYPE", "").strip()
BEAM_SIZE = max(1, _env_int("WHISPER_BEAM_SIZE", 5))
VAD = _env_bool("WHISPER_VAD", True)
# 앞 문장을 다음 문장의 문맥으로 쓸지 — 끄면 반복(환각) 루프가 줄어든다
CONDITION_ON_PREVIOUS = _env_bool("WHISPER_CONDITION_ON_PREVIOUS_TEXT", True)
CPU_THREADS = max(0, _env_int("WHISPER_CPU_THREADS", 0))
DOWNLOAD_ROOT = _env("WHISPER_DOWNLOAD_ROOT", os.path.join(os.path.dirname(os.path.abspath(__file__)), "models"))
PRELOAD = _env_bool("WHISPER_PRELOAD", True)
API_KEY = os.environ.get("STT_SERVER_API_KEY", "").strip() or None
MAX_BYTES = max(1, _env_int("STT_SERVER_MAX_MB", 200)) * 1024 * 1024
CONCURRENCY = max(1, _env_int("STT_SERVER_CONCURRENCY", 1))

RESPONSE_FORMATS = {"json", "text", "verbose_json", "srt", "vtt"}


class ApiError(Exception):
    def __init__(self, status: int, message: str, type_: str = "invalid_request_error", param: Optional[str] = None, code: Optional[str] = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.type = type_
        self.param = param
        self.code = code


def _error_body(message: str, type_: str, param: Optional[str] = None, code: Optional[str] = None) -> dict:
    return {"error": {"message": message, "type": type_, "param": param, "code": code}}


# ───────────────────────── 모델 ─────────────────────────

_model = None
_model_info: dict = {}
_model_lock = threading.Lock()
_slots = threading.BoundedSemaphore(CONCURRENCY)


def _resolve_device() -> tuple[str, str]:
    device = DEVICE_SETTING
    if device == "auto":
        try:
            import ctranslate2

            device = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
        except Exception:  # noqa: BLE001
            device = "cpu"
    compute = COMPUTE_SETTING or ("float16" if device == "cuda" else "int8")
    return device, compute


def get_model():
    global _model, _model_info
    if _model is not None:
        return _model
    with _model_lock:
        if _model is not None:
            return _model
        from faster_whisper import WhisperModel

        device, compute = _resolve_device()
        started = time.time()
        log.info("모델 불러오는 중: %s (device=%s, compute_type=%s, root=%s)", MODEL_NAME, device, compute, DOWNLOAD_ROOT)
        _model = WhisperModel(MODEL_NAME, device=device, compute_type=compute, cpu_threads=CPU_THREADS, download_root=DOWNLOAD_ROOT)
        _model_info = {"model": MODEL_NAME, "device": device, "compute_type": compute, "load_seconds": round(time.time() - started, 2)}
        log.info("모델 준비 완료 (%.1fs)", time.time() - started)
        return _model


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if PRELOAD:
        try:
            await run_in_threadpool(get_model)
        except Exception:  # noqa: BLE001
            log.exception("모델을 미리 불러오지 못했습니다 — 첫 요청에서 다시 시도합니다.")
    yield


app = FastAPI(title="Studio1216 STT server (faster-whisper)", version="1.0.0", lifespan=lifespan)


@app.exception_handler(ApiError)
async def _api_error_handler(_req: Request, exc: ApiError):
    return JSONResponse(status_code=exc.status, content=_error_body(exc.message, exc.type, exc.param, exc.code))


@app.exception_handler(RequestValidationError)
async def _validation_handler(_req: Request, exc: RequestValidationError):
    errs = exc.errors()
    first = errs[0] if errs else {}
    loc = first.get("loc") or []
    param = str(loc[-1]) if loc else None
    return JSONResponse(status_code=400, content=_error_body(f"Invalid request: {first.get('msg', 'validation error')}", "invalid_request_error", param))


def _check_auth(request: Request) -> None:
    if not API_KEY:
        return
    header = request.headers.get("authorization", "")
    token = header[7:].strip() if header.lower().startswith("bearer ") else ""
    if not token or not hmac.compare_digest(token, API_KEY):
        raise ApiError(401, "Incorrect API key provided.", "invalid_request_error", code="invalid_api_key")


# ───────────────────────── 형식 변환 ─────────────────────────


def _ts(seconds: float, sep: str) -> str:
    ms = max(0, int(round(seconds * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def to_srt(segments: List[dict]) -> str:
    out = []
    for i, s in enumerate(segments, start=1):
        out.append(f"{i}\n{_ts(s['start'], ',')} --> {_ts(s['end'], ',')}\n{s['text'].strip()}\n")
    return "\n".join(out)


def to_vtt(segments: List[dict]) -> str:
    out = ["WEBVTT\n"]
    for s in segments:
        out.append(f"{_ts(s['start'], '.')} --> {_ts(s['end'], '.')}\n{s['text'].strip()}\n")
    return "\n".join(out)


def _finite(x: Any, default: float = 0.0) -> float:
    try:
        f = float(x)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def run_transcription(path: str, language: Optional[str], prompt: Optional[str], temperature: Optional[float], word_timestamps: bool) -> dict:
    model = get_model()
    kwargs: dict[str, Any] = {
        "language": language,
        "task": "transcribe",
        "beam_size": BEAM_SIZE,
        "initial_prompt": prompt or None,
        "vad_filter": VAD,
        "word_timestamps": word_timestamps,
        "condition_on_previous_text": CONDITION_ON_PREVIOUS,
    }
    if temperature is not None and temperature > 0:
        kwargs["temperature"] = temperature
    segments_iter, info = model.transcribe(path, **kwargs)
    segments: List[dict] = []
    words: List[dict] = []
    for seg in segments_iter:
        segments.append(
            {
                "id": seg.id,
                "seek": seg.seek,
                "start": round(_finite(seg.start), 3),
                "end": round(_finite(seg.end), 3),
                "text": seg.text,
                "tokens": list(seg.tokens or []),
                "temperature": _finite(seg.temperature),
                "avg_logprob": _finite(seg.avg_logprob),
                "compression_ratio": _finite(seg.compression_ratio),
                "no_speech_prob": _finite(seg.no_speech_prob),
            }
        )
        if word_timestamps and seg.words:
            for w in seg.words:
                words.append({"word": w.word, "start": round(_finite(w.start), 3), "end": round(_finite(w.end), 3)})
    text = "".join(s["text"] for s in segments).strip()
    result = {
        "task": "transcribe",
        "language": info.language,
        "duration": round(_finite(info.duration), 3),
        "text": text,
        "segments": segments,
    }
    if word_timestamps:
        result["words"] = words
    return result


# ───────────────────────── 엔드포인트 ─────────────────────────


@app.get("/health")
async def health():
    return {"status": "ok", "model": MODEL_NAME, "loaded": _model is not None, **_model_info, "vad": VAD, "auth": bool(API_KEY)}


@app.get("/v1/models")
async def list_models(request: Request):
    _check_auth(request)
    return {"object": "list", "data": [{"id": MODEL_NAME, "object": "model", "created": 0, "owned_by": "stt-server"}]}


@app.post("/v1/audio/transcriptions")
async def transcriptions(
    request: Request,
    file: UploadFile = File(...),
    model: Optional[str] = Form(None),
    language: Optional[str] = Form(None),
    prompt: Optional[str] = Form(None),
    response_format: Optional[str] = Form("json"),
    temperature: Optional[float] = Form(None),
    timestamp_granularities: Optional[List[str]] = Form(None, alias="timestamp_granularities[]"),
):
    _check_auth(request)
    fmt = (response_format or "json").strip().lower()
    if fmt not in RESPONSE_FORMATS:
        raise ApiError(400, f"response_format '{fmt}' is not supported. Use one of: {', '.join(sorted(RESPONSE_FORMATS))}.", param="response_format")
    lang = (language or "").strip().lower() or None
    if lang == "auto":
        lang = None
    if lang is not None and not (2 <= len(lang) <= 3 and lang.isalpha()):
        raise ApiError(400, f"Invalid language '{language}'. Use an ISO-639-1 code such as 'ko' or 'en'.", param="language")
    granularities = {g.strip().lower() for g in (timestamp_granularities or []) if g}
    word_ts = fmt == "verbose_json" and "word" in granularities
    if model and model not in (MODEL_NAME, "whisper-1"):
        log.info("요청 모델 '%s' 대신 불러온 모델 '%s' 로 처리합니다.", model, MODEL_NAME)

    suffix = os.path.splitext(file.filename or "")[1][:8] or ".bin"
    tmp = tempfile.NamedTemporaryFile(prefix="stt-", suffix=suffix, delete=False)
    size = 0
    try:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_BYTES:
                raise ApiError(413, f"File is too large (limit {MAX_BYTES // (1024 * 1024)} MB).", param="file", code="file_too_large")
            tmp.write(chunk)
        tmp.close()
        if size == 0:
            raise ApiError(400, "The uploaded file is empty.", param="file")

        started = time.time()

        def work():
            with _slots:
                return run_transcription(tmp.name, lang, prompt, temperature, word_ts)

        try:
            result = await run_in_threadpool(work)
        except ApiError:
            raise
        except Exception as exc:  # noqa: BLE001
            text = str(exc).replace(tmp.name, file.filename or "upload")
            if "Invalid data" in text or "could not" in text.lower() or exc.__class__.__name__ in ("InvalidDataError", "FFmpegError"):
                raise ApiError(400, f"Could not decode the audio file: {text[:300]}", param="file", code="invalid_audio") from exc
            log.exception("전사 실패")
            raise ApiError(500, f"Transcription failed: {text[:300]}", "server_error") from exc
        log.info("전사 완료: %s · %.1f초 오디오 · %.1f초 소요 · 문장 %d개", file.filename, result["duration"], time.time() - started, len(result["segments"]))
    finally:
        try:
            tmp.close()
        except Exception:  # noqa: BLE001
            pass
        try:
            os.unlink(tmp.name)
        except OSError:
            pass

    if fmt == "json":
        return {"text": result["text"]}
    if fmt == "text":
        return PlainTextResponse(result["text"])
    if fmt == "srt":
        return PlainTextResponse(to_srt(result["segments"]), media_type="application/x-subrip")
    if fmt == "vtt":
        return PlainTextResponse(to_vtt(result["segments"]), media_type="text/vtt")
    return result


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=_env("HOST", "0.0.0.0"), port=_env_int("PORT", 8000))
