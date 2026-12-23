package api

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"farm-ring-server/internal/game"
	"farm-ring-server/internal/store"
)

const maxRequestBodyBytes = 1 << 20 // 1MB

type Config struct {
	StaticDir string
	StartedAt time.Time
}

type Server struct {
	store   *store.Store
	cfg     Config
	mux     *http.ServeMux
	limiter *ipRateLimiter
}

type ipBucket struct {
	tokens float64
	last   time.Time
}

type ipRateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*ipBucket
	rate    float64 // 每秒补充令牌数
	burst   float64
}

func newIPRateLimiter(rate, burst float64) *ipRateLimiter {
	return &ipRateLimiter{
		buckets: make(map[string]*ipBucket),
		rate:    rate,
		burst:   burst,
	}
}

func (rl *ipRateLimiter) allow(ip string) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	now := time.Now()
	b := rl.buckets[ip]
	if b == nil {
		rl.buckets[ip] = &ipBucket{tokens: rl.burst - 1, last: now}
		return true
	}
	elapsed := now.Sub(b.last).Seconds()
	b.last = now
	b.tokens = min(rl.burst, b.tokens+elapsed*rl.rate)
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func NewServer(st *store.Store, cfg Config) *Server {
	if cfg.StartedAt.IsZero() {
		cfg.StartedAt = time.Now()
	}
	s := &Server{
		store:   st,
		cfg:     cfg,
		mux:     http.NewServeMux(),
		limiter: newIPRateLimiter(25, 60),
	}
	s.registerRoutes()
	return s
}

func (s *Server) Handler() http.Handler {
	return s.corsAndLimitMiddleware(s.mux)
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("GET /api/v1/health", s.handleHealth)
	s.mux.HandleFunc("POST /api/v1/auth/guest", s.handleGuestLogin)
	s.mux.HandleFunc("POST /api/v1/auth/minigame", s.handleMiniGameLoginPlaceholder)
	s.mux.HandleFunc("GET /api/v1/profile", s.handleGetProfile)
	s.mux.HandleFunc("PUT /api/v1/profile", s.handleUpdateProfile)
	s.mux.HandleFunc("GET /api/v1/save", s.handleGetSave)
	s.mux.HandleFunc("PUT /api/v1/save", s.handlePutSave)
	s.mux.HandleFunc("GET /api/v1/levels", s.handleGetLevels)
	s.mux.HandleFunc("GET /api/v1/daily", s.handleGetDaily)
	s.mux.HandleFunc("POST /api/v1/daily/score", s.handleSubmitDailyScore)
	s.mux.HandleFunc("GET /api/v1/daily/leaderboard", s.handleDailyLeaderboard)
	s.mux.HandleFunc("POST /api/v1/telemetry", s.handleTelemetry)
	s.mux.HandleFunc("POST /api/v1/economy/reward", s.handleEconomyReward)

	if s.cfg.StaticDir != "" {
		s.mux.HandleFunc("/", s.handleStatic)
	}
}

func (s *Server) corsAndLimitMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			ip := clientIP(r)
			if !s.limiter.allow(ip) {
				writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "rate_limited"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func readJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	defer r.Body.Close()
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_json", "detail": err.Error()})
		return false
	}
	return true
}

func (s *Server) authPlayer(r *http.Request) (*store.PlayerProfile, error) {
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return nil, store.ErrUnauthorized
	}
	token := strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
	if token == "" {
		return nil, store.ErrUnauthorized
	}
	return s.store.AuthByToken(token)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":    "ok",
		"service":   "farm-ring-server",
		"uptimeSec": int64(time.Since(s.cfg.StartedAt).Seconds()),
		"time":      time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleGuestLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		DeviceID string `json:"deviceId"`
		Nickname string `json:"nickname"`
		Platform string `json:"platform"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	req.DeviceID = strings.TrimSpace(req.DeviceID)
	if len(req.DeviceID) < 4 || len(req.DeviceID) > 128 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_device_id"})
		return
	}
	token, profile, err := s.store.GuestLogin(req.DeviceID, strings.TrimSpace(req.Nickname), req.Platform)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "login_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":   token,
		"profile": profile,
	})
}

// handleMiniGameLoginPlaceholder 为未来接入微信/抖音 code2session 预留标准接口契约。
func (s *Server) handleMiniGameLoginPlaceholder(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Platform string `json:"platform"` // wechat | douyin
		Code     string `json:"code"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	writeJSON(w, http.StatusNotImplemented, map[string]any{
		"error":   "minigame_oauth_not_configured",
		"message": "Configure WECHAT_APP_ID/SECRET or DOUYIN_APP_ID/SECRET to enable code2session login.",
	})
}

func (s *Server) handleGetProfile(w http.ResponseWriter, r *http.Request) {
	p, err := s.authPlayer(r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profile": p})
}

func (s *Server) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	p, err := s.authPlayer(r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	var patch store.ProfilePatch
	if !readJSON(w, r, &patch) {
		return
	}
	updated, err := s.store.UpdateProfile(p.ID, patch)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "update_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profile": updated})
}

func (s *Server) handleGetSave(w http.ResponseWriter, r *http.Request) {
	p, err := s.authPlayer(r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	raw, err := s.store.GetSave(p.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusOK, map[string]any{"save": nil})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "load_save_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"save": json.RawMessage(raw)})
}

func (s *Server) handlePutSave(w http.ResponseWriter, r *http.Request) {
	p, err := s.authPlayer(r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	defer r.Body.Close()
	body, err := io.ReadAll(r.Body)
	if err != nil || !json.Valid(body) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_save_json"})
		return
	}
	if err := s.store.PutSave(p.ID, body); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "save_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "savedAt": time.Now().Unix()})
}

func (s *Server) handleGetLevels(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"version": 1,
		"levels":  game.MainCampaignCatalog(),
	})
}

func (s *Server) handleGetDaily(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = time.Now().UTC().Format("2006-01-02")
	}
	info := game.ComputeDailyChallenge(dateStr)
	board := s.store.GetDailyLeaderboard(info.Date, 20)
	writeJSON(w, http.StatusOK, map[string]any{
		"daily":       info,
		"leaderboard": board,
	})
}

func (s *Server) handleSubmitDailyScore(w http.ResponseWriter, r *http.Request) {
	p, err := s.authPlayer(r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	var req struct {
		Date       string  `json:"date"`
		Stars      int     `json:"stars"`
		ElapsedSec float64 `json:"elapsedSec"`
		UsedItems  int     `json:"usedItems"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := game.ValidateDailyScore(req.ElapsedSec, req.Stars, req.UsedItems); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_score", "detail": err.Error()})
		return
	}
	info := game.ComputeDailyChallenge(req.Date)
	board, rank, err := s.store.SubmitDailyScore(info.Date, p.ID, req.Stars, req.ElapsedSec, req.UsedItems)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "submit_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"date":        info.Date,
		"rank":        rank,
		"leaderboard": board,
	})
}

func (s *Server) handleDailyLeaderboard(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = time.Now().UTC().Format("2006-01-02")
	}
	info := game.ComputeDailyChallenge(dateStr)
	limit := 20
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 50 {
			limit = n
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"date":        info.Date,
		"leaderboard": s.store.GetDailyLeaderboard(info.Date, limit),
	})
}

func (s *Server) handleTelemetry(w http.ResponseWriter, r *http.Request) {
	var ev store.TelemetryEvent
	if !readJSON(w, r, &ev) {
		return
	}
	ev.EventName = strings.TrimSpace(ev.EventName)
	if ev.EventName == "" || len(ev.EventName) > 64 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_event_name"})
		return
	}
	if p, err := s.authPlayer(r); err == nil {
		ev.PlayerID = p.ID
	}
	if err := s.store.RecordTelemetry(ev); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "telemetry_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleEconomyReward(w http.ResponseWriter, r *http.Request) {
	p, err := s.authPlayer(r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	var req struct {
		Source   string `json:"source"`
		Currency string `json:"currency"`
		Amount   int    `json:"amount"`
		RefID    string `json:"refId"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Amount <= 0 || req.Amount > 5000 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_amount"})
		return
	}
	switch req.Source {
	case "ad_reward", "daily_win", "streak_bonus", "level_win", "shop_mock":
	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_source"})
		return
	}
	updated, rl, err := s.store.GrantReward(p.ID, req.Source, req.Currency, req.RefID, req.Amount)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "grant_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"profile": updated,
		"reward":  rl,
	})
}

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "not_found"})
		return
	}
	clean := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
	target := filepath.Join(s.cfg.StaticDir, clean)
	rel, err := filepath.Rel(s.cfg.StaticDir, target)
	if err != nil || strings.HasPrefix(rel, "..") {
		http.NotFound(w, r)
		return
	}
	info, err := os.Stat(target)
	if err == nil && !info.IsDir() {
		http.ServeFile(w, r, target)
		return
	}
	indexPath := filepath.Join(s.cfg.StaticDir, "index.html")
	if _, err := os.Stat(indexPath); err == nil {
		http.ServeFile(w, r, indexPath)
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]any{"error": "static_bundle_missing"})
}
