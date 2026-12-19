FROM rust:1-bookworm AS build
ARG CARGO_BUILD_JOBS=1
ENV CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS} \
    CARGO_INCREMENTAL=0
WORKDIR /src

COPY Cargo.toml Cargo.lock ./
COPY voice/Cargo.toml voice/Cargo.toml
COPY api/Cargo.toml api/Cargo.toml

RUN mkdir -p voice/src api/src \
 && echo 'fn main() {}' > voice/src/main.rs \
 && echo 'fn main() {}' > api/src/main.rs \
 && cargo build --release --locked -p api

COPY api/migrations api/migrations
COPY api/src api/src
RUN touch api/src/main.rs \
 && cargo build --release --locked -p api

FROM debian:bookworm-slim AS runner
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git gpg openssh-client \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && test "$(gpg --show-keys --with-colons /etc/apt/keyrings/docker.asc | awk -F: '$1 == "fpr" {print $10; exit}')" = 9DC858229FC7DD38854AE2D88D81803C0EBFCD88 \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin docker-buildx-plugin \
 && rm -rf /var/lib/apt/lists/*
COPY --link --from=build /src/target/release/api /usr/local/bin/api
ARG BUILD=dev
ENV BUILD=${BUILD}
ARG BUILD_VERSION=
ENV BUILD_VERSION=${BUILD_VERSION}
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["bash", "-c", "b=${SLOTS_RUNNER_BIND:-127.0.0.1:3099}; exec 3<>/dev/tcp/${b%:*}/${b##*:} && printf 'GET / HTTP/1.0\\r\\n\\r\\n' >&3 && head -n1 <&3 | grep -q '^HTTP/'"]
ENTRYPOINT ["/usr/local/bin/api"]
CMD ["slots-runner"]

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg poppler-utils \
 && rm -rf /var/lib/apt/lists/*
RUN useradd -r -u 10001 -s /usr/sbin/nologin app && mkdir /data && chown app:app /data
COPY --link --from=build /src/target/release/api /usr/local/bin/api
ARG BUILD=dev
ENV BUILD=${BUILD}
ARG BUILD_VERSION=
ENV BUILD_VERSION=${BUILD_VERSION}
USER app
EXPOSE 4000/tcp
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/4000 && printf 'GET /api/health HTTP/1.0\\r\\n\\r\\n' >&3 && head -n1 <&3 | grep -q ' 200 '"]
LABEL xyz.nodentity.migrate-additive="1"
ENTRYPOINT ["/usr/local/bin/api"]
