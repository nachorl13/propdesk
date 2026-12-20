# PropDesk: imagen de producción
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app

# Dependencias primero (aprovecha la caché de capas)
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev && npm cache clean --force

COPY index.html ./
COPY css ./css
COPY js ./js
COPY server/src ./server/src
COPY server/db ./server/db

RUN mkdir -p /app/server/data/uploads && chown -R node:node /app/server/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:${PORT:-3000}/healthz || exit 1
CMD ["node", "server/src/server.js"]
