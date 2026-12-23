# Build stage for client assets
FROM node:24-alpine AS client-builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY client/ ./client/
COPY vite.config.ts tsconfig*.json ./
RUN npm run build

# Build stage for server
FROM node:24-alpine AS server-builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY server.ts ./
COPY src/ ./src/
COPY shared/ ./shared/
COPY migrations/ ./migrations/
COPY --from=client-builder /app/dist ./dist

# Production stage
FROM node:24-alpine AS runner
WORKDIR /app

# Install dumb-init for proper signal handling
RUN apk add --no-cache dumb-init sqlite

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

# Copy built application
COPY --from=server-builder --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --from=server-builder --chown=nodejs:nodejs /app/package.json ./
COPY --from=server-builder --chown=nodejs:nodejs /app/server.ts ./
COPY --from=server-builder --chown=nodejs:nodejs /app/src ./src
COPY --from=server-builder --chown=nodejs:nodejs /app/shared ./shared
COPY --from=server-builder --chown=nodejs:nodejs /app/migrations ./migrations
COPY --from=server-builder --chown=nodejs:nodejs /app/dist ./dist

# Create data directory for SQLite database
RUN mkdir -p /app/data && chown nodejs:nodejs /app/data

USER nodejs

EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000
ENV DATABASE_PATH=/app/data/clinical.db

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "--import=tsx", "server.ts"]