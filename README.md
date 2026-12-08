# Farm Ring — 双模式果蔬收集 × 挪车益智休闲小游戏

基于 **TypeScript + Vite + 原生 Canvas 2D** 开发的竖屏（`750×1334`）纯前端休闲益智小游戏，将 **同心环轨道 / 矩形 Z 字折线轨道** 两种果蔬收集棋盘与 **停车场挪车调度 + 5 格候车位 + 四大策略道具** 融为一体，全模式严格保证果蔬数量与车辆总运力 `1:1` 精准匹配。

🎮 **在线试玩（GitHub Pages）**：https://simon77xx.github.io/farm-ring-game/

---

## 核心特色

- **双模式无缝切换（顶部「◎ 圆形 | ⊞ 矩形」）**
  - **圆形同心环模式**：果蔬按多层同心环/Ω 马蹄环等量排列，仅直接临路的最内圈可收集；消除后严格遵循**同角径向直线下落**补位，杜绝侧滑与越层。
  - **矩形 Z 字折线模式**：果蔬沿立体 Z 字圆角折线道路两侧等大规整排列，仅直接接触道路外轮廓的前排果蔬可收集；收集后同行后排严格水平直线前推，外墙木框三角箭头按确定性候选池顺序亮金光弹出新果蔬。
  - 两种模式均内置 **第 1 关新手流畅关 → 通关自动衔接第 2 关 9 色 272 果高密进阶关**。
- **9 色高对比车果 1:1 匹配 & 全图集高清渲染**
  - 9 种高对比果蔬与 9 色 8 方向 3D 车辆精灵一对一匹配，采用 3 张车模雪碧图集（`cars_S/M/L.png` + `cars_atlas.json`，含失败重试与散图兜底），完整呈现 **小车 4 / 中车 8 / 大车 12** 三种车型与清晰车顶方向箭头。
- **纯净手动调度 & 四大策略道具**
  - 下方停车场挪车、5 格基础候车槽（可看模拟广告单关临时扩至 7 槽）、独立 `VIP 专位` 在双模式下 100% 复用；候车区纯手动点击发车，无绿标剧透，回归纯粹益智推理。
  - 底部并排 4 项道具（每关 `0/3` 上限，首次免费、后续消耗钻石并内置模拟充值商店）：**刷新**（同尺寸组内重洗颜色）、**消除 VIP**（无视阻挡提车进轨或入 VIP 专位）、**排序**（急需色聚拢临路层）、**万能车**（全色收集 + 深层/候选池静默 `1:1` 配平）。
- **低耦合 MVC 内核与完备自测**
  - `src/core/` 纯 TypeScript 零 DOM 依赖，内置任务级幂等动画锁屏障 `AnimLockGuard`、双模式关卡校验器 `LevelValidator`、v4 本地存档读档与 16 项 Vitest 单元测试。

---

## 实机画面

| 圆形模式（第 1 关 · 径向直线下落） | 圆形模式（第 2 关 · 8 圈 9 色高密） | 矩形模式（第 1 关 · Z 字折线与箭头弹出） | 矩形模式（第 2 关 · 9 行 9 色 272 果） |
| :---: | :---: | :---: | :---: |
| ![圆形第1关](./screenshots/circ_lv1.png) | ![圆形第2关](./screenshots/circ_lv2.png) | ![矩形第1关](./screenshots/rect_lv1.png) | ![矩形第2关](./screenshots/rect_lv2.png) |

---

## 本地运行与测试

```bash
npm install
npm run dev      # 启动本地开发服务器
npm test         # 运行 16 项 Vitest 核心单元测试
npm run build    # TypeScript 类型检查 + Vite 生产打包
```

---

## 项目目录结构

```text
src/
├── config/
│   ├── themeConfig.ts       # 9 色果蔬、车模图集与 UI 配色映射
│   ├── levels.ts            # 圆形 1/2 关 & 矩形折线 1/2 关生成器（严格 1:1）
│   └── LevelValidator.ts    # 双模式几何零穿模、1:1 供需与停车场无死锁校验
├── core/
│   ├── types.ts             # 双模式领域模型与事件契约
│   ├── BoardModel.ts        # 统一 IBoardModel 接口、圆形同心环与严格径向直线补位
│   ├── RectBoardModel.ts    # 矩形折线棋盘、同行直线推进与入口箭头候选池弹出
│   ├── TrackPath.ts         # OmegaRingTrackPath 与 PolylineTrackPath 圆角折线轨道
│   ├── DispatchSource.ts    # 停车场多格占格、直线阻挡检测与预约回滚协议
│   ├── ParkingSlotModel.ts  # 5 格候车位与临时扩容管理
│   ├── ItemController.ts    # 四大道具状态机与商业化次数管理
│   ├── AnimLockGuard.ts     # 任务级幂等动画锁屏障
│   ├── StateEvaluator.ts    # 终局判定（含全部入口储备与动画屏障）
│   ├── Serializer.ts        # v4 双模式存档序列化
│   └── GameController.ts    # 双模式主控循环与状态流转
└── view/
    ├── AssetLoader.ts       # 雪碧图集优先加载（自动重试 + 分批散图兜底）
    ├── AnimRegistry.ts      # 逐节点补位/弹出动画与退场哨兵防护
    ├── CanvasRenderer.ts    # 750×1334 双模式 Canvas 2D 渲染器
    ├── SoundFX.ts           # Web Audio 合成音效
    └── GameApp.ts           # 输入路由与动画帧驱动
tests/
└── gameCore.spec.ts         # 16 项双模式核心逻辑与边界单元测试
```
