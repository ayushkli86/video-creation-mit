# Pinned Node 22.23.5 on Debian Trixie (FFmpeg 7+ with libx264).
FROM node:22.23.5-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && ffmpeg -hide_banner -encoders | grep -q libx264 \
  && node -e "const [maj,min]=process.versions.node.split('.').map(Number); if(maj<22||(maj===22&&min<23)) process.exit(1)"

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# .dockerignore admits only the runtime files named in the source manifest.
# Add new files with scripts/source-candidate.js, never with a directory rule.
COPY --chown=node:node . .

RUN mkdir -p /data && chown node:node /data /app && chmod 0700 /data

ENV NODE_ENV=production \
    PORT=4617 \
    VC_DATA=/data \
    VC_SELF_HOST=1 \
    VC_BIND=0.0.0.0 \
    VC_PUBLIC_ORIGIN=http://127.0.0.1:4617

USER node

EXPOSE 4617

HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4617)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
