# Runs the same server the app uses locally: one process, state in memory.
FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=7860

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY lib ./lib
COPY netlify/functions ./netlify/functions
COPY public ./public
COPY scripts ./scripts

EXPOSE 7860
CMD ["node", "scripts/serve.mjs"]
