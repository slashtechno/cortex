FROM python:3.14-slim

# Install build tools, git, Node.js (arm64)
RUN apt-get update -qq && apt-get install -y -qq \
    git \
    curl \
    xz-utils \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js 22 (arm64 binary for Apple Silicon)
RUN curl -fsSL https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-arm64.tar.xz \
    | tar -xJ -C /usr/local --strip-components=1

# Install uv
RUN pip install uv -q && rm -rf ~/.cache/pip

WORKDIR /sandbox

# Copy server
COPY server.py .

# Install deps
RUN pip install fastapi uvicorn httpx -q && rm -rf ~/.cache/pip

# Create workspace dir
RUN mkdir -p /workspace

EXPOSE 8103

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8103"]
