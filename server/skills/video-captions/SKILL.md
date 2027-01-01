---

name: video-captions
description: How to find out what is said in a video, from a link to it.
---

Get the captions, not the video:

```sh
uvx yt-dlp --skip-download --write-subs --write-auto-subs --sub-langs en --convert-subs srt -o video <address>
```

Change `en` to the language spoken. `--list-subs` shows which there are, and `--dump-json` has the title and description.
If there are none, say so.
