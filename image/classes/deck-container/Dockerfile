# holon deck-container — the harness image.
# PRE (the agent platform), the ambient dashboard and the deck client in one
# image; compose runs it twice with different commands. The mind is a sibling
# service or lives outside the container entirely.
#
# Debian bookworm with a supported Node. (Bookworm's own nodejs is 18, which
# stopped receiving security fixes in April 2025 — and apt's npm drags in
# 300 MB of packages.) Override BASE to change it.
ARG BASE=node:22-bookworm-slim
FROM ${BASE}

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/pre/web
# install.sh stages PRE's web/ here without node_modules: dependencies are
# installed for this image's platform, from the lockfile when there is one.
COPY web/package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; \
    else npm install --omit=dev --no-audit --no-fund; fi \
 && npm cache clean --force
COPY web/ ./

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
