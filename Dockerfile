FROM oven/bun:1
WORKDIR /app

# Install dependencies
COPY package.json bun.lock* ./
RUN bun install

# Copy source code
COPY . .

# Expose port
EXPOSE 3002

# Run server
CMD ["bun", "run", "server.ts"]
