FROM python:3.14-slim

# Install uv, curl, xz-utils, and Chromium (browser_* tools + the live
# supervised-view panel need a real browser). Chromium instead of
# `agent-browser install`'s own Chrome-for-Testing download: that download
# has no Linux ARM64 build, and this image is already ARM64-only (see the
# Node.js download below) — apt's Chromium works on both.
# poppler-utils: pdftotext, used by workspace_exec to extract text from
# uploaded PDFs server-side rather than adding a Python PDF dependency.
RUN apt-get update -qq && apt-get install -y -qq curl xz-utils chromium poppler-utils 2>/dev/null && rm -rf /var/lib/apt/lists/*
RUN pip install uv -q && rm -rf ~/.cache/pip
ENV AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium

# Install Node.js 22 (arm64 binary for Apple Silicon)
RUN curl -fsSL https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-arm64.tar.xz \
    | tar -xJ -C /usr/local --strip-components=1 \
    && npm install -g agent-browser

WORKDIR /app

# Unbuffered stdout/stderr: kernel_service's CONNECT proxy logs egress
# decisions via plain print() (see connect_proxy.py), and Docker's log
# driver only sees what's actually been flushed -- without this, those
# lines sit in Python's block-buffer (stdout isn't a TTY here) and can lag
# `docker logs` by an arbitrary, unpredictable amount.
ENV PYTHONUNBUFFERED=1

# Copy project files
COPY pyproject.toml .
COPY src/ src/
COPY config.toml .

# Install the package and all deps
RUN uv pip install --system -e . -q

# Expose web UI
EXPOSE 18789

CMD ["uvicorn", "cortex.main:app", "--host", "0.0.0.0", "--port", "18789"]
