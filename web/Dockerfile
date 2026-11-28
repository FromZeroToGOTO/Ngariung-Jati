# Pintu depan Sumping.ai: frontend React yang sudah dirakit + Caddy (HTTPS otomatis).
# Dibangun dari folder ROOT repo (karena ikut memakai Caddyfile di root):
#   docker build -f web/Dockerfile -t sumping-web .

# Tahap 1: rakit frontend menjadi file statis (folder dist/)
FROM node:22-alpine AS rakit
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
# VITE_API_URL sengaja kosong: frontend dan backend satu alamat, jadi memakai /api/v1 dan /socket.io
RUN npm run build

# Tahap 2: Caddy menyajikan halaman web dan meneruskan /api + /socket.io ke backend
FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=rakit /app/dist /srv
