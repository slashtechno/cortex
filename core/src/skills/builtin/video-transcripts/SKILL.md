---

name: video-transcripts
description: How to get what is said in a video or recording, from a link such as YouTube or a file. Read before summarizing, quoting or searching one.
---

# Video transcripts

Work in a new folder. `uvx` fetches the current `yt-dlp`, which most sites need; it handles YouTube, Vimeo, podcasts and many more.

## Captions first

They take seconds, where a transcription takes minutes.

```sh
uvx yt-dlp -q --no-playlist --skip-download --write-info-json --write-subs --write-auto-subs --sub-langs ".*-orig,en" --sub-format "json3/best" -o video "$URL"
jq -r '.title, .channel, .duration_string, (.chapters // [] | .[] | "\(.start_time) \(.title)")' video.info.json
for f in video.*.json3; do jq -r '.events[] | select(.segs) | "[\(.tStartMs / 1000 | floor)] \([.segs[].utf8] | join("") | gsub("\\s+"; " "))"' "$f" | grep -v '\] *$' > "${f%.json3}.txt"; done
```

`en-orig` or another `-orig` is automatic captions of what was said. `en` is often written by a person when the video is in English, and a machine translation when it is not. Other sites may give `vtt` files, which read as they are.

## No captions, or a file

```sh
uvx yt-dlp -q --no-playlist -f "ba/b" -o "audio.%(ext)s" "$URL"
cat > transcribe.py <<'PY'
import sys
from faster_whisper import WhisperModel
segments, _ = WhisperModel("base", device="cpu", compute_type="int8").transcribe(sys.argv[1])
for s in segments: print(f"[{int(s.start)}] {s.text.strip()}", flush=True)
PY
uv run --with faster-whisper --with "av<17" python transcribe.py audio.* > transcript.txt
```

Run the last line in the background for more than a few minutes of sound. The first use downloads the model, about 150 MB; `small` is slower and more accurate.

## Using it

- Read the whole transcript before summarizing. Automatic text gets names and numbers wrong, so check them against the title and description.
- Link a moment on YouTube with `&t=<seconds>s`.
- If the site refuses the download, say so rather than answering from the title or memory.
