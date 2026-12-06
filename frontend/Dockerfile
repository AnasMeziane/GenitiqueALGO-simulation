# RouteLab web app: built with Vite, served by nginx, which also proxies /api (HTTP + WebSocket) to the backend.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Tile settings are compiled into the bundle; override them with --build-arg (empty VITE_TILE_URL = no tiles).
ARG VITE_TILE_URL=https://tile.openstreetmap.org/{z}/{x}/{y}.png
ARG VITE_TILE_MAX_ZOOM=19
ENV VITE_API_URL= \
    VITE_TILE_URL=$VITE_TILE_URL \
    VITE_TILE_MAX_ZOOM=$VITE_TILE_MAX_ZOOM
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
