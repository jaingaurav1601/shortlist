# Runs the same server the app uses locally: one process, state in memory.
# Used when the app is hosted as a container (Hugging Face Spaces, Render, Fly).
FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=7860

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund

COPY lib ./lib
COPY netlify/functions ./netlify/functions
COPY public ./public
COPY scripts ./scripts
COPY 1-shortlist-demo.mp4 ./

EXPOSE 7860
CMD ["node", "scripts/serve.mjs"]
