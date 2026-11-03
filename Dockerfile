FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4080 \
    STORAGE_DRIVER=sqlite \
    SESSION_DRIVER=sqlite \
    SQLITE_MIRROR_JSON=true

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
RUN mkdir -p /app/data

EXPOSE 4080

CMD ["node", "server.js"]
