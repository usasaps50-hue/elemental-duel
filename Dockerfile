FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server.js game.js ./
COPY shared ./shared
COPY public ./public
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
