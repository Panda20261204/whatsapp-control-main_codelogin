FROM node:20-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY app.js ./
COPY src ./src

RUN mkdir -p /app/storage/sessions /app/logs \
    && chown -R node:node /app

ENV NODE_ENV=production
ENV PORT=8080
ENV STORAGE_PATH=/app/storage/sessions

EXPOSE 8080

USER node

CMD ["node", "app.js"]
