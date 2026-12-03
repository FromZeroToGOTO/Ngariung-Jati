# Backend Sumping.ai (Express + Socket.IO). Build dari root repository:
#   docker build -f api/Dockerfile -t sumping-api .
# Saat container menyala: jalankan migration yang belum dijalankan, lalu nyalakan server.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app/api

# Pasang library dulu (lapisan ini di-cache selama package*.json tidak berubah).
# --omit=dev: library khusus tes (supertest, socket.io-client) tidak ikut ke server
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY api/knexfile.js ./
COPY api/src ./src
COPY shared /app/shared

# Jangan jalan sebagai root
USER node

EXPOSE 3000

# Docker menandai container "unhealthy" kalau /health tidak menjawab
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "-c", "node ./node_modules/knex/bin/cli.js migrate:latest && node src/server.js"]
