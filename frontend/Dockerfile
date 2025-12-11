FROM oven/bun:1 AS builder
WORKDIR /app

# Install dependencies
COPY package.json package-lock.json ./
RUN bun install

# Copy source
COPY . .

# Build
ARG VITE_API_BASE
ENV VITE_API_BASE=$VITE_API_BASE
RUN bun run build

# Serve stage
FROM oven/bun:1
WORKDIR /app
COPY --from=builder /app/dist ./dist

# Install separate server
RUN bun install -g serve

EXPOSE 5173
CMD ["serve", "-s", "dist", "-l", "5173"]
