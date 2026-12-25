# 스튜디오1216 자체 호스팅 STT 서버 (faster-whisper, OpenAI 호환 API)
#
#   CPU:  docker build -t studio1216-stt stt-server
#         docker run -p 8000:8000 -v stt-models:/models studio1216-stt
#   GPU:  docker build --build-arg BASE=nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04 -t studio1216-stt:gpu stt-server
#         docker run --gpus all -p 8000:8000 -v stt-models:/models -e WHISPER_DEVICE=cuda studio1216-stt:gpu
#
ARG BASE=python:3.13-slim-bookworm
FROM ${BASE}

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WHISPER_MODEL=large-v3-turbo \
    WHISPER_DEVICE=auto \
    WHISPER_DOWNLOAD_ROOT=/models \
    HOST=0.0.0.0 \
    PORT=8000

# CUDA 베이스 이미지에는 파이썬이 없으므로 설치한다 (python:slim 이면 건너뜀)
RUN if ! command -v python3 >/dev/null 2>&1; then \
      apt-get update && apt-get install -y --no-install-recommends python3 python3-pip python3-venv && rm -rf /var/lib/apt/lists/*; \
    fi

WORKDIR /app
COPY requirements.txt .
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --upgrade pip && /opt/venv/bin/pip install -r requirements.txt
COPY app.py .

RUN useradd --create-home --uid 10001 stt && mkdir -p /models && chown stt:stt /models
USER stt
VOLUME ["/models"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s CMD python3 -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"

CMD ["/opt/venv/bin/python", "app.py"]
