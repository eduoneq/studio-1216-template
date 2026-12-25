# 테스트 픽스처

| 파일 | 용도 | 출처 |
| --- | --- | --- |
| `tone-3s.wav` | 정상 음성 파일 업로드·분석 (S12-F01) | ffmpeg `sine` 생성 |
| `video-with-audio.mp4` | 영상 업로드·오디오 추출 | ffmpeg `testsrc` + `sine` 생성 |
| `video-noaudio.mp4` | 오디오 트랙 없음 → 실패 사유 표시 | ffmpeg `testsrc` 생성 |
| `corrupt.mp3` | 손상 파일 → 분석 실패 사유 표시 | 무작위 바이트 |
| `not-media.txt` | 지원하지 않는 형식 → 실패 사유 표시 | — |
| `motion-loop.mp4` | Higgsfield 목이 돌려주는 5초 모션 결과 (960×540) | ffmpeg `color` + `drawbox` 생성 |
| `motion-loop-vertical.mp4` | Higgsfield 목이 세로 원본 이미지에 돌려주는 5초 모션 결과 (540×960, 소리 없음) | `motion-loop.mp4` 가운데를 ffmpeg 로 잘라 생성 |
| `hf-vertical.webp` | Higgsfield 목이 세로 화면비(9:16 등) 요청에 돌려주는 이미지 (576×1024) | `public/brand/covers/quotes-lg.webp` 를 ffmpeg 로 잘라 cwebp 변환 |
| `hf-square.webp` | Higgsfield 목이 1:1 요청에 돌려주는 이미지 (768×768) | 같은 방법 |
| `live-recorder.weba` | 바로 녹음이 만드는 파일 — 머리에 길이가 없는 Opus WebM(약 6.7초). 길이 재기·오디오 추출 검증 | Chrome MediaRecorder(가짜 마이크 신호음) 녹음 |
| `jfk-speech.mp3` | 실제 음성 전사(STT) 검증 | J.F. Kennedy 취임 연설 일부 (퍼블릭 도메인), transformers.js-docs |

추가 음성 샘플(`interview.wav`, `dialogue.wav`)은 테스트 실행 시 Hugging Face 에서 `tests/.tmp/` 로 내려받는다(저장소에 포함하지 않음).
