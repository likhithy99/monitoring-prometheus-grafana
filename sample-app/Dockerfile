FROM node:20-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --production --silent

COPY index.js ./

# Run as non-root
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:8080/ || exit 1

CMD ["node", "index.js"]
