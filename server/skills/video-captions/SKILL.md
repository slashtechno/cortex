---

name: video-captions
description: Finds out what is said in a video. Use when the user sends a link to a video, such as one on YouTube.
---

Get the captions, not the video:

```sh
uvx yt-dlp --skip-download --write-subs --write-auto-subs --sub-langs en --convert-subs srt -o video <address>
```

Change `en` to the language spoken. `--list-subs` shows which there are, and `--dump-json` has the title and description.
If there are none, say so.
