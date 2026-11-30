# syntax=docker/dockerfile:1

# ============================================================
# Librería Magna · imagen de producción
# Etapa 1: resuelve solo dependencias de producción.
# ============================================================
FROM node:22-alpine AS dependencias
WORKDIR /app

# bcrypt es un módulo nativo: en Alpine (musl) se compila desde el código fuente.
RUN apk add --no-cache --virtual .build-deps python3 make g++

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev \
    && npm cache clean --force \
    && apk del .build-deps

# ============================================================
# Etapa 2: imagen final mínima, sin herramientas de compilación.
# ============================================================
FROM node:22-alpine AS produccion

# app.js resuelve el frontend con path.join(__dirname, '..', 'frontend'),
# por lo que backend/ y frontend/ deben ser hermanos dentro de /app.
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

COPY --from=dependencias --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node backend/package.json ./package.json
COPY --chown=node:node backend ./backend
COPY --chown=node:node frontend ./frontend
# docsRoutes.js resuelve la especificación con ../../docs/openapi.yaml.
COPY --chown=node:node docs/openapi.yaml ./docs/openapi.yaml

# .dockerignore excluye backend/data, así que el directorio hay que crearlo en
# la imagen: un volumen nombrado nuevo se monta root:root y `node` no podría
# crear los archivos de portadas (500 en la subida).
RUN mkdir -p /app/backend/data/covers && chown -R node:node /app/backend/data

WORKDIR /app/backend
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
