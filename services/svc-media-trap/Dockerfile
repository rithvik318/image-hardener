FROM node:18
RUN apt-get update && apt-get install -y curl jq
WORKDIR /app
COPY . .
EXPOSE 3006
CMD ["node", "server.js"]
