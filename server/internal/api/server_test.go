package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"farm-ring-server/internal/store"
)

func setupTestServer(t *testing.T) http.Handler {
	t.Helper()
	st, err := store.New(t.TempDir())
	if err != nil {
		t.Fatalf("store.New failed: %v", err)
	}
	return NewServer(st, Config{StartedAt: time.Now()}).Handler()
}

func doJSON(t *testing.T, h http.Handler, method, path, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestHealthAndLevels(t *testing.T) {
	h := setupTestServer(t)

	rec := doJSON(t, h, http.MethodGet, "/api/v1/health", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	lvRec := doJSON(t, h, http.MethodGet, "/api/v1/levels", "", nil)
	if lvRec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", lvRec.Code)
	}
	var resp struct {
		Levels []map[string]any `json:"levels"`
	}
	if err := json.Unmarshal(lvRec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode levels: %v", err)
	}
	if len(resp.Levels) != 12 {
		t.Fatalf("expected 12 campaign levels, got %d", len(resp.Levels))
	}
}

func TestAuthProfileSaveDailyAndRewardFlow(t *testing.T) {
	h := setupTestServer(t)

	// 未登录访问受保护接口返回 401
	if rec := doJSON(t, h, http.MethodGet, "/api/v1/profile", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", rec.Code)
	}

	// 游客登录
	loginRec := doJSON(t, h, http.MethodPost, "/api/v1/auth/guest", "", map[string]any{
		"deviceId": "dev-test-0001",
		"nickname": "阿橙",
		"platform": "web",
	})
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}
	var loginResp struct {
		Token   string               `json:"token"`
		Profile *store.PlayerProfile `json:"profile"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginResp); err != nil {
		t.Fatalf("decode login: %v", err)
	}
	if loginResp.Token == "" || loginResp.Profile.Nickname != "阿橙" {
		t.Fatalf("unexpected login response: %+v", loginResp)
	}

	// 更新档案（主题、连胜、星级）
	upRec := doJSON(t, h, http.MethodPut, "/api/v1/profile", loginResp.Token, map[string]any{
		"themeId":       "autumn",
		"unlockedOrder": 4,
		"winStreak":     3,
		"stars":         map[string]int{"1": 3, "2": 2},
	})
	if upRec.Code != http.StatusOK {
		t.Fatalf("update profile failed: %d %s", upRec.Code, upRec.Body.String())
	}

	// 存档上传与回读
	savePayload := map[string]any{"version": 4, "levelId": 2, "diamonds": 55}
	if rec := doJSON(t, h, http.MethodPut, "/api/v1/save", loginResp.Token, savePayload); rec.Code != http.StatusOK {
		t.Fatalf("put save failed: %d", rec.Code)
	}
	getSave := doJSON(t, h, http.MethodGet, "/api/v1/save", loginResp.Token, nil)
	if getSave.Code != http.StatusOK || !bytes.Contains(getSave.Body.Bytes(), []byte(`"levelId":2`)) {
		t.Fatalf("unexpected save body: %s", getSave.Body.String())
	}

	// 每日挑战确定性 + 排行榜提交 + 防作弊拒绝
	d1 := doJSON(t, h, http.MethodGet, "/api/v1/daily?date=2026-12-23", "", nil)
	d2 := doJSON(t, h, http.MethodGet, "/api/v1/daily?date=2026-12-23", "", nil)
	if d1.Body.String() != d2.Body.String() {
		t.Fatalf("daily seed not deterministic: %s vs %s", d1.Body.String(), d2.Body.String())
	}
	if rec := doJSON(t, h, http.MethodPost, "/api/v1/daily/score", loginResp.Token, map[string]any{
		"date": "2026-12-23", "stars": 3, "elapsedSec": 1.2, "usedItems": 0,
	}); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected invalid score 400, got %d", rec.Code)
	}
	scRec := doJSON(t, h, http.MethodPost, "/api/v1/daily/score", loginResp.Token, map[string]any{
		"date": "2026-12-23", "stars": 3, "elapsedSec": 62.5, "usedItems": 1,
	})
	if scRec.Code != http.StatusOK {
		t.Fatalf("submit score failed: %d %s", scRec.Code, scRec.Body.String())
	}
	var scResp struct {
		Rank int `json:"rank"`
	}
	_ = json.Unmarshal(scRec.Body.Bytes(), &scResp)
	if scResp.Rank != 1 {
		t.Fatalf("expected rank 1, got %d", scResp.Rank)
	}

	// 奖励发放 + 埋点上报
	rwRec := doJSON(t, h, http.MethodPost, "/api/v1/economy/reward", loginResp.Token, map[string]any{
		"source": "daily_win", "currency": "diamonds", "amount": 25, "refId": "daily-2026-12-23",
	})
	if rwRec.Code != http.StatusOK {
		t.Fatalf("reward failed: %d %s", rwRec.Code, rwRec.Body.String())
	}
	telRec := doJSON(t, h, http.MethodPost, "/api/v1/telemetry", loginResp.Token, map[string]any{
		"eventName": "level_win", "levelId": 1, "mode": "circular",
	})
	if telRec.Code != http.StatusOK {
		t.Fatalf("telemetry failed: %d %s", telRec.Code, telRec.Body.String())
	}
}
