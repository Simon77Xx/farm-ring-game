package game

import (
	"fmt"
	"hash/fnv"
	"time"
)

// LevelMeta 描述主线关卡路线图上的单个节点元数据。
type LevelMeta struct {
	Order      int    `json:"order"`
	LevelID    int    `json:"levelId"`
	Mode       string `json:"mode"` // circular | rect
	Title      string `json:"title"`
	Difficulty string `json:"difficulty"` // easy | normal | hard | boss
	Tag        string `json:"tag"`
}

// DailyInfo 描述某一天全服共享的每日挑战种子与参数。
type DailyInfo struct {
	Date          string `json:"date"`
	Seed          int64  `json:"seed"`
	Mode          string `json:"mode"`
	Title         string `json:"title"`
	TargetTimeSec int    `json:"targetTimeSec"`
	RewardDiamond int    `json:"rewardDiamond"`
}

// MainCampaignCatalog 返回 12 关主线锯齿难度编排（穿插圆形与矩形高塔模式）。
func MainCampaignCatalog() []LevelMeta {
	return []LevelMeta{
		{Order: 1, LevelID: 1, Mode: "circular", Title: "第 1 关", Difficulty: "easy", Tag: "新手果园"},
		{Order: 2, LevelID: 101, Mode: "rect", Title: "第 2 关", Difficulty: "easy", Tag: "三弯初探"},
		{Order: 3, LevelID: 2, Mode: "circular", Title: "第 3 关", Difficulty: "normal", Tag: "九色环轨"},
		{Order: 4, LevelID: 102, Mode: "rect", Title: "第 4 关", Difficulty: "hard", Tag: "四层高塔"},
		{Order: 5, LevelID: 3, Mode: "circular", Title: "第 5 关", Difficulty: "easy", Tag: "丰收快车"},
		{Order: 6, LevelID: 103, Mode: "rect", Title: "第 6 关", Difficulty: "normal", Tag: "蛇形驿站"},
		{Order: 7, LevelID: 4, Mode: "circular", Title: "第 7 关", Difficulty: "normal", Tag: "旋风谷场"},
		{Order: 8, LevelID: 104, Mode: "rect", Title: "第 8 关", Difficulty: "boss", Tag: "金秋首领"},
		{Order: 9, LevelID: 5, Mode: "circular", Title: "第 9 关", Difficulty: "easy", Tag: "狂欢奖励"},
		{Order: 10, LevelID: 105, Mode: "rect", Title: "第 10 关", Difficulty: "normal", Tag: "星夜货运"},
		{Order: 11, LevelID: 6, Mode: "circular", Title: "第 11 关", Difficulty: "hard", Tag: "极限满仓"},
		{Order: 12, LevelID: 106, Mode: "rect", Title: "第 12 关", Difficulty: "boss", Tag: "庄园之巅"},
	}
}

// ComputeDailyChallenge 根据 YYYY-MM-DD 生成确定性的全服同图种子。
func ComputeDailyChallenge(dateStr string) DailyInfo {
	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		dateStr = time.Now().UTC().Format("2006-01-02")
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte("farm-ring-daily:" + dateStr))
	sum := h.Sum32()

	mode := "circular"
	title := "每日环轨挑战"
	if sum%2 == 1 {
		mode = "rect"
		title = "每日高塔挑战"
	}
	seed := int64(100000 + (sum % 899999))
	target := 95 + int(sum%45)
	return DailyInfo{
		Date:          dateStr,
		Seed:          seed,
		Mode:          mode,
		Title:         fmt.Sprintf("%s (%s)", title, dateStr[5:]),
		TargetTimeSec: target,
		RewardDiamond: 25,
	}
}

// ValidateDailyScore 对上报的每日挑战成绩执行基础防作弊边界校验。
func ValidateDailyScore(elapsedSec float64, stars int, usedItems int) error {
	if elapsedSec < 5 || elapsedSec > 7200 {
		return fmt.Errorf("invalid elapsedSec: %.2f", elapsedSec)
	}
	if stars < 1 || stars > 3 {
		return fmt.Errorf("invalid stars: %d", stars)
	}
	if usedItems < 0 || usedItems > 100 {
		return fmt.Errorf("invalid usedItems: %d", usedItems)
	}
	return nil
}
