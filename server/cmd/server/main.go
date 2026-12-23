package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"farm-ring-server/internal/api"
	"farm-ring-server/internal/store"
)

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	addr := flag.String("addr", envOr("PORT_ADDR", ":8080"), "HTTP listen address")
	dataDir := flag.String("data", envOr("DATA_DIR", "./data"), "Directory for atomic JSON persistence")
	staticDir := flag.String("static", envOr("STATIC_DIR", "../dist"), "Optional built frontend dist directory")
	flag.Parse()

	if p := os.Getenv("PORT"); p != "" && *addr == ":8080" {
		*addr = ":" + p
	}

	st, err := store.New(*dataDir)
	if err != nil {
		log.Fatalf("init store failed: %v", err)
	}

	srv := api.NewServer(st, api.Config{
		StaticDir: *staticDir,
		StartedAt: time.Now(),
	})

	httpSrv := &http.Server{
		Addr:              *addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Printf("farm-ring-server listening on %s (data=%s, static=%s)", *addr, *dataDir, *staticDir)
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen failed: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(ctx)
	log.Println("farm-ring-server stopped cleanly")
}
