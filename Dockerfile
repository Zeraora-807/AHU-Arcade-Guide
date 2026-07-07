FROM node:20-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4080

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY public ./public
COPY data ./data

EXPOSE 4080

CMD ["node", "server.js"]
