FROM node:22-alpine AS build
WORKDIR /srv
COPY package*.json .
RUN npm install
COPY . .
RUN npm run build
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /srv/dist /usr/share/nginx/html
USER 101
