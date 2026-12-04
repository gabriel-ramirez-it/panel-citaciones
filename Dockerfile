FROM node:22.13-alpine
WORKDIR /app
COPY server.js package.json ./
COPY servidor ./servidor
COPY public ./public
# Los datos NO van dentro de la imagen (son datos personales): se montan como volumen.
#   docker run -d -p 127.0.0.1:8080:8080 -v /ruta/datos:/app/datos \
#     -e HOST=0.0.0.0 -e PANEL_HOSTS=localhost,<nombre del sitio> \
#     -e ADMIN_USUARIO=<usuario dev> -e ADMIN_CLAVE=<clave larga solo para el primer arranque> panel-citacion
RUN mkdir -p /app/datos && chown -R node:node /app/datos
USER node
ENV PORT=8080 ACTUALIZACIONES=0
EXPOSE 8080
VOLUME ["/app/datos"]
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null --header "Host: localhost" http://127.0.0.1:8080/salud || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
