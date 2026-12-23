FROM node:22-alpine
WORKDIR /app
COPY . .
RUN cp index.html public/index.html && node build-worker.js && cp worker.js worker.mjs
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server-node.mjs"]
