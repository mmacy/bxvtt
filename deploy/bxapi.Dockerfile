# bxapi at the release in .bxapi-version, for bxvtt to call. The release workflow publishes this image as
# ghcr.io/mmacy/bxvtt-bxapi, tagged with the bxapi version. It also holds bxvtt-backup, which copies bxvtt's and
# bxapi's databases before a container starts, and bxvtt-bxapi-start, which converts the database of bxapi 0.24.0
# before it starts bxapi. See docs/hosting/containers.md.
#
# Build it from the repository root:
#   docker build -f deploy/bxapi.Dockerfile --build-arg BXAPI_REF="$(cat .bxapi-version)" .

FROM python:3.14-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /usr/local/bin/uv
ARG BXAPI_REF
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/bxapi
WORKDIR /src
RUN test -n "$BXAPI_REF" || { echo "Pass --build-arg BXAPI_REF, such as v0.25.1." >&2; exit 1; }
RUN python -c "import sys, urllib.request; urllib.request.urlretrieve(sys.argv[1], '/tmp/bxapi.tar.gz')" \
      "https://github.com/mmacy/bxapi/archive/refs/tags/${BXAPI_REF}.tar.gz" \
 && tar -xzf /tmp/bxapi.tar.gz --strip-components=1 -C /src \
 && rm /tmp/bxapi.tar.gz
RUN uv sync --locked --no-dev --no-editable

FROM python:3.14-slim
ARG BXAPI_REF
LABEL org.opencontainers.image.source="https://github.com/mmacy/bxvtt" \
      org.opencontainers.image.description="bxapi ${BXAPI_REF}, the rules service behind bxvtt" \
      org.opencontainers.image.version="${BXAPI_REF}" \
      org.opencontainers.image.licenses="MIT AND LicenseRef-OGL-1.0a"
RUN useradd --uid 1000 --user-group --no-create-home --home-dir /data bxapi \
 && mkdir /data && chown bxapi:bxapi /data
COPY --from=build /opt/bxapi /opt/bxapi
COPY --chmod=755 deploy/bxvtt-backup.py /usr/local/bin/bxvtt-backup
COPY --chmod=755 deploy/bxapi-start.py /usr/local/bin/bxvtt-bxapi-start
# Both commands import it, and Python looks in a script's own directory first.
COPY --chmod=644 deploy/bxapi_files.py /usr/local/bin/bxapi_files.py
# bxvtt is the only client, for every game at once, so a limit per client would stop a walk in a busy game. The value is
# here and not in the unit file because an installed server updates its images by itself, but not its unit files.
ENV PATH=/opt/bxapi/bin:$PATH \
    BXAPI_HOST=0.0.0.0 \
    BXAPI_PORT=8640 \
    BXAPI_DATABASE=/data/bxapi-layout-5.db \
    BXAPI_RATE_LIMIT_PER_MINUTE=0
WORKDIR /data
USER bxapi
VOLUME /data
EXPOSE 8640
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ.get('BXAPI_PORT', '8640') + '/health', timeout=4)"]
CMD ["bxvtt-bxapi-start"]
