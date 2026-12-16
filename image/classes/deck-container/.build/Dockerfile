# holon deck-container — the harness tier of the image pipeline.
# One container carrying PRE (the individual agentic platform) + the deck
# client, so any Docker host becomes a holondeck. The mind (llama-server)
# runs as a sibling service in compose.yaml when a model is configured;
# without one, PRE falls back to whatever provider the owner sets — or the
# deck runs reflex-only against an external small model.
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends nodejs npm python3 curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/pre/web
# Build context is assembled by install.sh: it stages the PRE repo's web/
# directory and the holon deck client here before invoking docker.
COPY web/ ./
RUN npm install --omit=dev --no-audit --no-fund

COPY holon_deck.py /usr/local/bin/holon-deck
RUN chmod +x /usr/local/bin/holon-deck

# The ambient dashboard: conversation with beautiful typography, served
# as an optional profile. Stdlib Python — same discipline as everything else.
COPY ambient/ /opt/ambient/

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENV PRE_WEB_PORT=7749 \
    HOME=/root
EXPOSE 7749

ENTRYPOINT ["/entrypoint.sh"]