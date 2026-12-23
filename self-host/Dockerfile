# DocLab's web tools with one small web server, and nothing else: no shell, no
# package manager, no other program. The files beside this one are the release
# archive's: "docker build -t doclab-web ." in that folder makes the image that
# is at ghcr.io/alij1991/doclab-web. The server is Static Web Server (MIT or
# Apache-2.0, https://static-web-server.net).
FROM ghcr.io/static-web-server/static-web-server:2.44.4@sha256:9816c7236b4ff2b591f0866870943efd56887803bf6fd4e7d7195790933b58d9

LABEL org.opencontainers.image.title="DocLab web tools" \
      org.opencontainers.image.description="Free PDF tools that run in the visitor's browser. Files are never uploaded, to this server or any other." \
      org.opencontainers.image.source="https://github.com/alij1991/doclab-web" \
      org.opencontainers.image.documentation="https://doc-lab.net/self-host/" \
      org.opencontainers.image.version="{version}" \
      org.opencontainers.image.revision="{commit}" \
      org.opencontainers.image.licenses="MIT"

COPY LICENSE static-web-server-LICENSE.txt /licenses/
COPY sws.toml /sws.toml
COPY site /site

ENV SERVER_CONFIG_FILE=/sws.toml SERVER_ROOT=/site SERVER_PORT=8080
# Any user will do: the server only reads its own files.
USER 65532:65532
EXPOSE 8080
