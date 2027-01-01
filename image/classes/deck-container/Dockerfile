# holon deck-container — three images from one file.
#
#   deck  (the default)  PRE, the ambient dashboard and the deck client;
#                        compose runs it twice with different commands
#   ears                 whisper.cpp's server — the deck's hearing; built
#                        only when the voice tier is enabled
#   mouth                Piper and a small server — the deck's voice; built
#                        only when the deck was installed with --mouth
#
# The mind is a sibling service or lives outside the container entirely.
#
# Debian bookworm with a supported Node. (Bookworm's own nodejs is 18, which
# stopped receiving security fixes in April 2025 — and apt's npm drags in
# 300 MB of packages.) Override BASE to change it.
ARG BASE=node:22-bookworm-slim
ARG EARS_BASE=debian:bookworm-slim
ARG MOUTH_BASE=python:3.12-slim-bookworm

# ── ears ─────────────────────────────────────────────────────────────
# Built from source because upstream publishes whisper.cpp images for
# x86-64 only, and a deck is as likely to be a Mac or a Pi.
FROM ${EARS_BASE} AS ears-build
ARG WHISPER_REF=v1.9.6
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --quiet --depth 1 --branch "${WHISPER_REF}" https://github.com/ggml-org/whisper.cpp /src
# Tuned to this machine's CPU when the compiler can manage it, portable
# otherwise: inside a VM the compiler cannot always name the CPU it is on
# (Docker on Apple Silicon is the usual case) and the tuned build fails.
RUN build() { rm -rf /src/build \
      && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
               -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DGGML_NATIVE="$1" >/dev/null \
      && cmake --build /src/build --target whisper-server -j "$(nproc)" >/tmp/build.log 2>&1; } \
 && { build ON || { echo "[holon] a build tuned to this CPU failed; building a portable one"; build OFF; } \
      || { tail -40 /tmp/build.log; exit 1; }; } \
 && test -x /src/build/bin/whisper-server

FROM ${EARS_BASE} AS ears
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=ears-build /src/build/bin/whisper-server /usr/local/bin/whisper-server
EXPOSE 8080
ENTRYPOINT ["whisper-server"]

# ── mouth ────────────────────────────────────────────────────────────
# Piper and the small server around it: replies read aloud, made on this
# machine. Piper is installed from its published wheels (x86-64 and arm64).
FROM ${MOUTH_BASE} AS mouth
COPY mouth/requirements.txt /opt/mouth/requirements.txt
RUN pip install --no-cache-dir --disable-pip-version-check -r /opt/mouth/requirements.txt
COPY mouth/server.py /opt/mouth/server.py
ENV PYTHONUNBUFFERED=1
EXPOSE 8871
ENTRYPOINT ["python3", "/opt/mouth/server.py", "--host", "0.0.0.0", "--port", "8871", "--dir", "/voices"]

# ── deck ─────────────────────────────────────────────────────────────
# The last stage: a build that names no target makes this one.
FROM ${BASE} AS deck

# chromium: PRE loads search results, reads pages built by JavaScript and makes
# PDFs through a headless browser. Without one, a web search from the deck is
# answered with the search engine's "prove you are human" page. Debian's
# package, because Chrome for Testing has no linux/arm64 build; the fonts are
# for the PDFs.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 curl ca-certificates \
      chromium fonts-liberation \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/pre/web
# install.sh stages PRE's web/ here without node_modules: dependencies are
# installed for this image's platform, from the lockfile when there is one.
COPY web/package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; \
    else npm install --omit=dev --no-audit --no-fund; fi \
 && npm cache clean --force
COPY web/ ./
RUN if [ -f holon-vision/package-lock.json ]; then \
      npm ci --prefix holon-vision --omit=dev --ignore-scripts --no-audit --no-fund \
      && node -e "require('./holon-vision/node_modules/sharp'); require('./holon-native.cjs'); if (!require('./holon-wrench.cjs').intact()) process.exit(1)" \
      && echo '[]' | python3 -I -S wrench-trend.py \
      && npm cache clean --force; fi

COPY holon_deck.py /usr/local/bin/holon-deck
COPY ambient/ /opt/ambient/
COPY mind_probe.py /opt/holon/mind_probe.py
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /usr/local/bin/holon-deck /entrypoint.sh

# What this image was built from — read at boot, so the deck can say so.
COPY holon-build.json /etc/holon/build.json

ENV PRE_WEB_PORT=7749 \
    HOME=/root
EXPOSE 7749 7750

ENTRYPOINT ["/entrypoint.sh"]
