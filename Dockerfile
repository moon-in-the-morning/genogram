# Zero-dependency Node app — no build step, no npm install.
FROM node:20-alpine
WORKDIR /app
COPY . .
EXPOSE 4321
CMD ["node", "server.mjs"]
