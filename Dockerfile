# Boardiators game server (and the game files). No dependencies to install.
FROM node:22-alpine
WORKDIR /app
COPY package.json index.html styles.css ./
COPY src ./src
COPY server ./server
COPY assets ./assets
ENV PORT=8080 DB_PATH=/data/boardiators.db
VOLUME /data
EXPOSE 8080
RUN mkdir -p /data && chown node /data
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
