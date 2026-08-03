FROM python:3.14-slim

# Install uv, curl, xz-utils
RUN apt-get update -qq && apt-get install -y -qq curl xz-utils 2>/dev/null && rm -rf /var/lib/apt/lists/*
RUN pip install uv -q && rm -rf ~/.cache/pip

# Install Node.js 22 (arm64 binary for Apple Silicon)
RUN curl -fsSL https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-arm64.tar.xz \
    | tar -xJ -C /usr/local --strip-components=1 \
    && npm install -g agent-browser 2>/dev/null || true

WORKDIR /app

# Copy project files
COPY pyproject.toml .
COPY src/ src/
COPY config.toml .

# Install the package and all deps
RUN uv pip install --system -e . -q

# Expose web UI
EXPOSE 18789

CMD ["uvicorn", "cortex.main:app", "--host", "0.0.0.0", "--port", "18789"]
