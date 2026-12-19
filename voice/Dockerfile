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
 && cargo build --release --locked -p voice

COPY voice/src voice/src
RUN touch voice/src/main.rs \
 && cargo build --release --locked -p voice

FROM debian:bookworm-slim
RUN useradd -r -u 10001 -s /usr/sbin/nologin app
COPY --link --from=build /src/target/release/voice /usr/local/bin/voice
ARG BUILD=dev
ENV BUILD=${BUILD}
USER app
EXPOSE 7881/tcp
EXPOSE 7883/udp
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/7881 && printf 'GET /health HTTP/1.0\\r\\n\\r\\n' >&3 && grep -q ' 200 ' <&3"]
ENTRYPOINT ["/usr/local/bin/voice"]
