FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Suga needs a real ICMP echo implementation. Grant the capability to this
# executable only; the Node service itself runs unprivileged below.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates iputils-ping libcap2-bin \
    && ping_bin="$(command -v ping)" \
    && setcap cap_net_raw+ep "$ping_bin" \
    && getcap "$ping_bin" | grep -Eq 'cap_net_raw=ep' \
    && rm -rf /var/lib/apt/lists/*

# Install the bundled Telegram workspace from the lockfile before copying source.
COPY package.json package-lock.json ./
COPY telegram-bot/package.json ./telegram-bot/package.json
RUN npm ci --omit=dev

COPY . .
RUN mkdir -p /data && chown node:node /data
USER node
CMD ["node", "combined.mjs"]
