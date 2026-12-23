package store

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

const (
	maxTelemetryEvents = 2000
	maxRewardLogs      = 1000
	maxLeaderboardSize = 50
)

var (
	ErrUnauthorized = errors.New("unauthorized")
	ErrNotFound     = errors.New("not found")
)

type PlayerProfile struct {
	ID            string         `json:"id"`
	Nickname      string         `json:"nickname"`
	Platform      string         `json:"platform"` // web | wechat | douyin
	DeviceID      string         `json:"deviceId,omitempty"`
	OpenID        string         `json:"openId,omitempty"`
	Diamonds      int            `json:"diamonds"`
	Coins         int            `json:"coins"`
	WinStreak     int            `json:"winStreak"`
	BestStreak    int            `json:"bestStreak"`
	ThemeID       string         `json:"themeId"`
	UnlockedOrder int            `json:"unlockedOrder"`
	Stars         map[string]int `json:"stars"` // levelOrder -> 1..3
	CreatedAt     int64          `json:"createdAt"`
	UpdatedAt     int64          `json:"updatedAt"`
}

type LeaderboardEntry struct {
	PlayerID   string  `json:"playerId"`
	Nickname   string  `json:"nickname"`
	Stars      int     `json:"stars"`
	ElapsedSec float64 `json:"elapsedSec"`
	UsedItems  int     `json:"usedItems"`
	Submitted  int64   `json:"submittedAt"`
}

type TelemetryEvent struct {
	PlayerID  string         `json:"playerId,omitempty"`
	EventName string         `json:"eventName"`
	LevelID   int            `json:"levelId,omitempty"`
	Mode      string         `json:"mode,omitempty"`
	Meta      map[string]any `json:"meta,omitempty"`
	Timestamp int64          `json:"timestamp"`
}

type RewardLog struct {
	ID        string `json:"id"`
	PlayerID  string `json:"playerId"`
	Source    string `json:"source"` // ad_reward | daily_win | streak_bonus | shop_mock
	Amount    int    `json:"amount"`
	Currency  string `json:"currency"` // diamonds | coins
	RefID     string `json:"refId,omitempty"`
	Timestamp int64  `json:"timestamp"`
}

type persistedData struct {
	Players     map[string]*PlayerProfile    `json:"players"`
	DeviceIndex map[string]string            `json:"deviceIndex"`
	TokenIndex  map[string]string            `json:"tokenIndex"`
	Saves       map[string]json.RawMessage   `json:"saves"`
	DailyScores map[string][]LeaderboardEntry `json:"dailyScores"`
	Telemetry   []TelemetryEvent             `json:"telemetry"`
	RewardLogs  []RewardLog                  `json:"rewardLogs"`
}

// Store 提供线程安全且原子落盘的轻量 JSON 存储。
type Store struct {
	mu       sync.RWMutex
	filePath string
	data     persistedData
}

func New(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	s := &Store{
		filePath: filepath.Join(dataDir, "farm_ring_data.json"),
		data: persistedData{
			Players:     make(map[string]*PlayerProfile),
			DeviceIndex: make(map[string]string),
			TokenIndex:  make(map[string]string),
			Saves:       make(map[string]json.RawMessage),
			DailyScores: make(map[string][]LeaderboardEntry),
			Telemetry:   make([]TelemetryEvent, 0),
			RewardLogs:  make([]RewardLog, 0),
		},
	}
	if err := s.load(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) load() error {
	raw, err := os.ReadFile(s.filePath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read store file: %w", err)
	}
	if len(raw) == 0 {
		return nil
	}
	var loaded persistedData
	if err := json.Unmarshal(raw, &loaded); err != nil {
		return fmt.Errorf("decode store file: %w", err)
	}
	if loaded.Players == nil {
		loaded.Players = make(map[string]*PlayerProfile)
	}
	if loaded.DeviceIndex == nil {
		loaded.DeviceIndex = make(map[string]string)
	}
	if loaded.TokenIndex == nil {
		loaded.TokenIndex = make(map[string]string)
	}
	if loaded.Saves == nil {
		loaded.Saves = make(map[string]json.RawMessage)
	}
	if loaded.DailyScores == nil {
		loaded.DailyScores = make(map[string][]LeaderboardEntry)
	}
	s.data = loaded
	return nil
}

func (s *Store) flushLocked() error {
	raw, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.filePath + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.filePath)
}

func randomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func cloneProfile(p *PlayerProfile) *PlayerProfile {
	cp := *p
	cp.Stars = make(map[string]int, len(p.Stars))
	for k, v := range p.Stars {
		cp.Stars[k] = v
	}
	return &cp
}

func (s *Store) GuestLogin(deviceID, nickname, platform string) (string, *PlayerProfile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if platform == "" {
		platform = "web"
	}
	now := time.Now().Unix()

	var profile *PlayerProfile
	if pid, ok := s.data.DeviceIndex[deviceID]; ok {
		profile = s.data.Players[pid]
	}
	if profile == nil {
		idSuffix, err := randomHex(6)
		if err != nil {
			return "", nil, err
		}
		pid := "p_" + idSuffix
		if nickname == "" {
			nickname = "农场主_" + idSuffix[:4]
		}
		profile = &PlayerProfile{
			ID:            pid,
			Nickname:      nickname,
			Platform:      platform,
			DeviceID:      deviceID,
			Diamonds:      30,
			Coins:         0,
			WinStreak:     0,
			BestStreak:    0,
			ThemeID:       "orchard",
			UnlockedOrder: 1,
			Stars:         make(map[string]int),
			CreatedAt:     now,
			UpdatedAt:     now,
		}
		s.data.Players[pid] = profile
		s.data.DeviceIndex[deviceID] = pid
	} else if nickname != "" && profile.Nickname != nickname {
		profile.Nickname = nickname
		profile.UpdatedAt = now
	}

	token, err := randomHex(20)
	if err != nil {
		return "", nil, err
	}
	s.data.TokenIndex[token] = profile.ID
	if err := s.flushLocked(); err != nil {
		return "", nil, err
	}
	return token, cloneProfile(profile), nil
}

func (s *Store) AuthByToken(token string) (*PlayerProfile, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	pid, ok := s.data.TokenIndex[token]
	if !ok {
		return nil, ErrUnauthorized
	}
	p := s.data.Players[pid]
	if p == nil {
		return nil, ErrUnauthorized
	}
	return cloneProfile(p), nil
}

type ProfilePatch struct {
	Nickname      *string        `json:"nickname,omitempty"`
	ThemeID       *string        `json:"themeId,omitempty"`
	UnlockedOrder *int           `json:"unlockedOrder,omitempty"`
	WinStreak     *int           `json:"winStreak,omitempty"`
	BestStreak    *int           `json:"bestStreak,omitempty"`
	Diamonds      *int           `json:"diamonds,omitempty"`
	Coins         *int           `json:"coins,omitempty"`
	Stars         map[string]int `json:"stars,omitempty"`
}

func (s *Store) UpdateProfile(playerID string, patch ProfilePatch) (*PlayerProfile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	p := s.data.Players[playerID]
	if p == nil {
		return nil, ErrNotFound
	}
	if patch.Nickname != nil && *patch.Nickname != "" {
		rn := []rune(*patch.Nickname)
		if len(rn) > 16 {
			rn = rn[:16]
		}
		p.Nickname = string(rn)
	}
	if patch.ThemeID != nil {
		switch *patch.ThemeID {
		case "orchard", "autumn", "nightmarket":
			p.ThemeID = *patch.ThemeID
		}
	}
	if patch.UnlockedOrder != nil && *patch.UnlockedOrder > p.UnlockedOrder {
		if *patch.UnlockedOrder <= 999 {
			p.UnlockedOrder = *patch.UnlockedOrder
		}
	}
	if patch.WinStreak != nil && *patch.WinStreak >= 0 && *patch.WinStreak <= 9999 {
		p.WinStreak = *patch.WinStreak
	}
	if patch.BestStreak != nil && *patch.BestStreak > p.BestStreak && *patch.BestStreak <= 9999 {
		p.BestStreak = *patch.BestStreak
	}
	if p.WinStreak > p.BestStreak {
		p.BestStreak = p.WinStreak
	}
	if patch.Diamonds != nil && *patch.Diamonds >= 0 && *patch.Diamonds <= 1000000 {
		p.Diamonds = *patch.Diamonds
	}
	if patch.Coins != nil && *patch.Coins >= 0 && *patch.Coins <= 10000000 {
		p.Coins = *patch.Coins
	}
	if patch.Stars != nil {
		if p.Stars == nil {
			p.Stars = make(map[string]int)
		}
		for k, v := range patch.Stars {
			if v >= 1 && v <= 3 && v > p.Stars[k] {
				p.Stars[k] = v
			}
		}
	}
	p.UpdatedAt = time.Now().Unix()
	if err := s.flushLocked(); err != nil {
		return nil, err
	}
	return cloneProfile(p), nil
}

func (s *Store) PutSave(playerID string, raw json.RawMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.Players[playerID] == nil {
		return ErrNotFound
	}
	s.data.Saves[playerID] = append(json.RawMessage(nil), raw...)
	return s.flushLocked()
}

func (s *Store) GetSave(playerID string) (json.RawMessage, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	raw, ok := s.data.Saves[playerID]
	if !ok {
		return nil, ErrNotFound
	}
	return append(json.RawMessage(nil), raw...), nil
}

func (s *Store) SubmitDailyScore(dateStr string, playerID string, stars int, elapsedSec float64, usedItems int) ([]LeaderboardEntry, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	p := s.data.Players[playerID]
	if p == nil {
		return nil, 0, ErrNotFound
	}
	now := time.Now().Unix()
	entries := s.data.DailyScores[dateStr]
	idx := -1
	for i := range entries {
		if entries[i].PlayerID == playerID {
			idx = i
			break
		}
	}
	newEntry := LeaderboardEntry{
		PlayerID:   playerID,
		Nickname:   p.Nickname,
		Stars:      stars,
		ElapsedSec: elapsedSec,
		UsedItems:  usedItems,
		Submitted:  now,
	}
	isBetter := func(a, b LeaderboardEntry) bool {
		if a.Stars != b.Stars {
			return a.Stars > b.Stars
		}
		if a.ElapsedSec != b.ElapsedSec {
			return a.ElapsedSec < b.ElapsedSec
		}
		return a.UsedItems < b.UsedItems
	}
	if idx == -1 {
		entries = append(entries, newEntry)
	} else {
		entries[idx].Nickname = p.Nickname
		if isBetter(newEntry, entries[idx]) {
			entries[idx] = newEntry
		}
	}
	sort.Slice(entries, func(i, j int) bool {
		return isBetter(entries[i], entries[j])
	})
	if len(entries) > maxLeaderboardSize {
		entries = entries[:maxLeaderboardSize]
	}
	s.data.DailyScores[dateStr] = entries
	rank := 0
	for i := range entries {
		if entries[i].PlayerID == playerID {
			rank = i + 1
			break
		}
	}
	if err := s.flushLocked(); err != nil {
		return nil, 0, err
	}
	cp := append([]LeaderboardEntry(nil), entries...)
	return cp, rank, nil
}

func (s *Store) GetDailyLeaderboard(dateStr string, limit int) []LeaderboardEntry {
	s.mu.RLock()
	defer s.mu.RUnlock()

	entries := s.data.DailyScores[dateStr]
	if limit <= 0 || limit > len(entries) {
		limit = len(entries)
	}
	return append([]LeaderboardEntry(nil), entries[:limit]...)
}

func (s *Store) RecordTelemetry(ev TelemetryEvent) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ev.Timestamp == 0 {
		ev.Timestamp = time.Now().Unix()
	}
	s.data.Telemetry = append(s.data.Telemetry, ev)
	if len(s.data.Telemetry) > maxTelemetryEvents {
		s.data.Telemetry = s.data.Telemetry[len(s.data.Telemetry)-maxTelemetryEvents:]
	}
	return s.flushLocked()
}

func (s *Store) GrantReward(playerID, source, currency, refID string, amount int) (*PlayerProfile, RewardLog, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	p := s.data.Players[playerID]
	if p == nil {
		return nil, RewardLog{}, ErrNotFound
	}
	if currency == "coins" {
		p.Coins += amount
	} else {
		currency = "diamonds"
		p.Diamonds += amount
	}
	p.UpdatedAt = time.Now().Unix()
	idSuffix, err := randomHex(6)
	if err != nil {
		return nil, RewardLog{}, err
	}
	rl := RewardLog{
		ID:        "r_" + idSuffix,
		PlayerID:  playerID,
		Source:    source,
		Amount:    amount,
		Currency:  currency,
		RefID:     refID,
		Timestamp: p.UpdatedAt,
	}
	s.data.RewardLogs = append(s.data.RewardLogs, rl)
	if len(s.data.RewardLogs) > maxRewardLogs {
		s.data.RewardLogs = s.data.RewardLogs[len(s.data.RewardLogs)-maxRewardLogs:]
	}
	if err := s.flushLocked(); err != nil {
		return nil, RewardLog{}, err
	}
	return cloneProfile(p), rl, nil
}
