FROM node:22-alpine

WORKDIR /app

COPY package.json version.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm --prefix server install --omit=dev && npm --prefix client install

COPY server ./server
COPY client ./client

RUN npm --prefix client run build

ENV NODE_ENV=production
ENV PORT=3001

EXPOSE 3001

CMD ["node", "server/src/index.js"]
