#!/usr/bin/env bash
# STT 서버 점검: 상태 → 모델 목록 → 예시 음성(tests/fixtures/jfk-speech.mp3) 전사
#   ./smoke-test.sh                 (기본 http://127.0.0.1:8000)
#   STT_URL=http://host:8000 STT_SERVER_API_KEY=... ./smoke-test.sh
set -euo pipefail
URL="${STT_URL:-http://127.0.0.1:8000}"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AUDIO="${1:-$DIR/../tests/fixtures/jfk-speech.mp3}"
AUTH=()
if [[ -n "${STT_SERVER_API_KEY:-}" ]]; then AUTH=(-H "Authorization: Bearer ${STT_SERVER_API_KEY}"); fi

echo "== GET $URL/health"
curl -fsS "$URL/health"; echo
echo "== GET $URL/v1/models"
curl -fsS "${AUTH[@]}" "$URL/v1/models"; echo
echo "== POST $URL/v1/audio/transcriptions ($AUDIO)"
OUT="$(curl -fsS "${AUTH[@]}" "$URL/v1/audio/transcriptions" \
  -F "file=@${AUDIO}" -F "model=whisper-1" -F "language=en" \
  -F "response_format=verbose_json" -F "timestamp_granularities[]=segment")"
echo "$OUT" | head -c 600; echo
if echo "$OUT" | grep -qi "your country"; then
  echo "OK — 전사 결과에 예상 문장이 있습니다."
else
  echo "확인 필요 — 예상 문장(\"your country\")이 없습니다." >&2
  exit 1
fi
