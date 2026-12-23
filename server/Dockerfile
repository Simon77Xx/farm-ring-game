FROM golang:1.24-alpine AS builder
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/farm-ring-server ./cmd/server

FROM alpine:3.21
RUN adduser -D -u 10001 appuser && mkdir -p /data /static && chown -R appuser:appuser /data /static
WORKDIR /app
COPY --from=builder /out/farm-ring-server /app/farm-ring-server
USER appuser
ENV PORT_ADDR=":8080" DATA_DIR="/data" STATIC_DIR="/static"
EXPOSE 8080
ENTRYPOINT ["/app/farm-ring-server"]
