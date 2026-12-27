FROM node:22-bookworm-slim AS server-build
WORKDIR /app
COPY server/package*.json ./
RUN npm ci --ignore-scripts
COPY server/ ./
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim AS api
WORKDIR /app
COPY --from=server-build /app/node_modules ./node_modules
COPY --from=server-build /app/dist ./dist
USER node
CMD ["node", "dist/index.js"]

FROM node:22-bookworm-slim AS client-build
WORKDIR /app
COPY client/package*.json ./
RUN npm ci --ignore-scripts
COPY client/ ./
ENV VITE_API_URL=http://127.0.0.1:5580
ENV VITE_SOCKET_WEBSOCKET_ONLY=true
RUN npm run build

FROM nginx:1.28-alpine AS gateway
COPY --from=client-build /app/dist /usr/share/nginx/html
COPY infra/distributed/nginx.conf /etc/nginx/conf.d/default.conf
