# 스튜디오1216 자체 호스팅 STT 서버 (faster-whisper)

**사용량 요금 없이** 자체 서버에서 Whisper 음성 인식을 돌리는 작은 서버입니다(서버 받아쓰기의 한 가지 선택지).
OpenAI `POST /v1/audio/transcriptions` 와 같은 형식이라 앱에서는 주소만 바꾸면 됩니다. 녹음 파일이 외부 STT 업체로 나가지 않습니다.

- 엔진: [faster-whisper](https://github.com/SYSTRAN/faster-whisper) 1.2.1 (CTranslate2) — CPU(int8) 또는 NVIDIA GPU(float16)
- 기본 모델: `large-v3-turbo` (다국어·한국어 지원). 처음 실행할 때 Hugging Face 에서 내려받아 `models/` 에 저장합니다.
- 무음 구간 건너뛰기(VAD) 기본 사용, 결과는 OpenAI `verbose_json` 형식(문장별 시작·끝 시각)

> 정확도·속도는 모델·장비·녹음 상태에 따라 크게 달라 이 문서에서 수치를 약속하지 않습니다. 실제 녹음으로 확인한 뒤 모델을 정하세요.

## 1. 실행

### Python (venv)

```bash
cd stt-server
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
WHISPER_MODEL=large-v3-turbo .venv/bin/python app.py      # http://0.0.0.0:8000
```

- Python 3.12 ~ 3.13 (고정한 numpy 2.5 가 3.12 이상 필요). FFmpeg 는 따로 설치하지 않아도 됩니다(PyAV 휠에 포함).
- 빠르게 동작만 확인하려면 `WHISPER_MODEL=tiny` (약 75MB, 정확도 낮음).
- 외부 접속을 막으려면 `HOST=127.0.0.1` 로 실행하거나 `STT_SERVER_API_KEY` 를 설정하세요.

### Docker

```bash
# CPU
docker build -t studio1216-stt stt-server
docker run -d --name stt -p 8000:8000 -v stt-models:/models studio1216-stt

# NVIDIA GPU (CUDA 12 + cuDNN 9)
docker build --build-arg BASE=nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04 -t studio1216-stt:gpu stt-server
docker run -d --gpus all -p 8000:8000 -v stt-models:/models -e WHISPER_DEVICE=cuda studio1216-stt:gpu
```

`/models` 볼륨에 모델이 저장되어 다시 시작해도 다시 내려받지 않습니다.

## 2. 앱(스튜디오1216)에 연결

앱 서버의 `.env.local`:

```bash
STT_BASE_URL=http://127.0.0.1:8000/v1
STT_MODEL=large-v3-turbo          # 표시·기록용 (서버는 불러온 모델로 처리)
STT_LABEL=자체 Whisper 서버          # 화면에 보이는 이름
STT_API_KEY=                        # STT_SERVER_API_KEY 를 설정했다면 같은 값
STT_LANGUAGE=ko
STT_CHUNK_SECONDS=600               # CPU 로 느리면 300 정도로 낮춰 구간당 처리 시간을 줄이세요
STT_TIMEOUT_SEC=1800                # 구간 하나를 기다리는 최대 시간
```

앱을 다시 시작하면 **설정·연동** 화면의 음성 인식 카드에 `자체 Whisper 서버` 가 “사용 가능”으로 보이고,
파일 목록의 **전사 시작** 에서 고를 수 있습니다. 긴 녹음은 앱이 무음 구간에서 나눠 차례로 보내고 시간 정보를 이어 붙입니다.
프로젝트의 **용어 힌트**는 `prompt` 로 함께 전달됩니다.

## 3. 환경 변수

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `WHISPER_MODEL` | `large-v3-turbo` | `tiny`·`base`·`small`·`medium`·`large-v3`·`large-v3-turbo`, 또는 CTranslate2 모델 폴더 경로/HF 저장소 |
| `WHISPER_DEVICE` | `auto` | `cpu` · `cuda` (`auto` 는 GPU 가 있으면 사용) |
| `WHISPER_COMPUTE_TYPE` | (자동) | 비우면 cuda=`float16`, cpu=`int8` |
| `WHISPER_BEAM_SIZE` | `5` | 빔 크기 (작을수록 빠름) |
| `WHISPER_VAD` | `1` | 무음 구간 건너뛰기 |
| `WHISPER_CONDITION_ON_PREVIOUS_TEXT` | `1` | `0` 이면 같은 말 반복(환각)이 줄어듭니다 — 작은 모델에서 권장 |
| `WHISPER_CPU_THREADS` | `0` | CPU 스레드 수 (0 = 자동) |
| `WHISPER_DOWNLOAD_ROOT` | `./models` | 모델 저장 폴더 |
| `WHISPER_PRELOAD` | `1` | 시작할 때 모델을 미리 불러옴 |
| `STT_SERVER_API_KEY` | (없음) | 설정하면 `Authorization: Bearer <키>` 필요 |
| `STT_SERVER_MAX_MB` | `200` | 업로드 한도(MB) |
| `STT_SERVER_CONCURRENCY` | `1` | 동시에 처리할 요청 수 |
| `HOST` / `PORT` | `0.0.0.0` / `8000` | 바인딩 주소 |

## 4. API

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| `GET` | `/health` | `{status, model, loaded, device, compute_type, vad, auth}` |
| `GET` | `/v1/models` | OpenAI 형식 모델 목록 |
| `POST` | `/v1/audio/transcriptions` | multipart: `file`(필수), `model`, `language`(`ko`·`en`… / 비우거나 `auto` 면 자동 감지), `prompt`, `response_format`(`json`·`text`·`verbose_json`·`srt`·`vtt`), `temperature`, `timestamp_granularities[]`(`segment`·`word`) |

`verbose_json` 응답:

```json
{
  "task": "transcribe", "language": "en", "duration": 11.0,
  "text": "And so my fellow Americans, ask not what your country can do for you, ask what you can do for your country.",
  "segments": [{ "id": 1, "seek": 0, "start": 0.0, "end": 11.0, "text": " And so my fellow Americans, ...", "tokens": [50364, 400], "temperature": 0.0, "avg_logprob": -0.29, "compression_ratio": 1.35, "no_speech_prob": 0.08 }]
}
```

오류는 OpenAI 와 같은 형태입니다: `{"error": {"message", "type", "param", "code"}}`
(401 키 오류 · 400 잘못된 언어/형식/손상된 오디오 · 413 용량 초과 · 500 처리 실패). 앱은 이를 한국어 사유로 바꿔 파일 목록에 남깁니다.

## 5. 점검

```bash
./smoke-test.sh                                   # 상태·모델·예시 음성(jfk-speech.mp3) 전사
# 앱 작업 파이프라인까지 포함한 통합 테스트 (저장소 루트에서)
STT_INTEGRATION_URL=http://127.0.0.1:8000/v1 npx vitest run tests/unit/stt-server-integration.test.ts
```

## 6. 문제 해결

- **모델을 내려받지 못함**: 방화벽이 Hugging Face 의 xet 저장소(`cas-server.xethub.hf.co`)를 막는 환경이면 `HF_HUB_DISABLE_XET=1` 을 설정하세요(일반 HTTPS 내려받기 사용). 인터넷이 없는 서버는 다른 곳에서 모델 폴더를 내려받아 복사한 뒤 `WHISPER_MODEL=/경로/모델폴더` 로 지정합니다.
- **`open() got an unexpected keyword argument 'metadata_errors'`**: PyAV 19 이상과 faster-whisper 1.2.1 의 호환 문제입니다. `requirements.txt` 의 `av==18.1.0` 고정을 지켜 주세요.
- **CPU 에서 너무 느림**: `WHISPER_MODEL=small` 또는 `medium`, `WHISPER_BEAM_SIZE=1`, 앱의 `STT_CHUNK_SECONDS=300`. GPU 가 있으면 GPU 이미지를 사용하세요.
- **GPU 를 못 찾음**: `nvidia-smi` 로 드라이버 확인, Docker 는 `--gpus all` 과 NVIDIA Container Toolkit 이 필요합니다. `WHISPER_DEVICE=cuda` 로 강제하면 오류 원인이 로그에 남습니다.
