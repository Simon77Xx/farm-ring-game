# Farm Ring — 环形轨道果蔬收集小游戏

一款基于 **TypeScript + Vite + HTML5 Canvas + WebAudio** 开发的农场题材休闲益智小游戏，将 **停车场带箭头挪车解谜** 与 **多层同心环路径颜色收集** 融为一体。

- **在线试玩（GitHub Pages）**：https://simon77xx.github.io/farm-ring-game/
- **纯净竖屏模式**：在地址后加 `?capture=1` 可隐藏侧边控制台进入沉浸模式

---

## 游戏画面预览

| 第 1 关 · 阳光果园（3 圈 4 色新手关 + 彩虹万能车） | 第 2 关 · 丰收漩涡（7 圈 8 色高难进阶关） |
| :---: | :---: |
| ![Level 1 Gameplay](./screenshots/level1_gameplay.png) | ![Level 2 7 Rings](./screenshots/level2_7rings.png) |

---

## 核心玩法亮点

- **一体化挪车 + 环形轨道收集**：
  - 点击下方停车场中前方无阻挡的车辆出库（被他车阻挡时会触发撞击回弹抖动反馈）；
  - **智能颜色分流**：车辆颜色与最内圈果蔬匹配时直接驶入环形轨道收集；暂不匹配则驶入中间 5 个候车槽暂存；
  - 补位后最内圈露出匹配颜色时，对应候车槽亮起呼吸提示，点击即可二次发车上轨；
  - 候车槽凑齐 **3 辆同色未满载车** 时自动合成为大容量车辆直接上轨。
- **双关递进挑战**：
  - **第 1 关（新手流畅关）**：3 层同心环 × 16 槽（48 颗、4 色）+ 宽松 `4×5` 停车场；
  - **第 2 关（进阶高难关）**：**7 层同心环 × 16 槽（112 颗、8 色）** + 紧凑 `6×6` 大/中/小混排交错停车场。
- **丰富道具与交互体验**：
  - 内置 **扩展车位（+1）**、**队列洗色**、**彩虹万能车**（吸收任意颜色水果）三大道具；
  - 支持 **×1 / ×2 倍速**、**暂停/恢复**（含浏览器切后台自动暂停）、**本地存档/读档**、独立/共享容量模式切换以及纯 WebAudio 合成的连击音效。

---

## 工程架构特点

项目采用 **三层解耦 + MVC** 结构，核心游戏逻辑层对 DOM/Canvas 完全零依赖，可脱离浏览器独立运行单元测试：

```text
src/
├── core/        # 纯 TypeScript 核心逻辑层（零 DOM 依赖）
│   ├── GameController.ts    # 主循环协调器、统一时间缩放与状态流转
│   ├── BoardModel.ts        # 多层同心环模型与“严格近圈优先”级联补位策略
│   ├── TrackPath.ts         # Ω 环形弧长参数化采样 + 区间接触扫描（防倍速漏收）
│   ├── DispatchSource.ts    # 停车场网格足迹/射线阻挡与预约清场交接/回滚协议
│   ├── ParkingSlotModel.ts  # 候车槽管理、扩位上限与 3 同色合成检测
│   ├── AnimLockGuard.ts     # (levelGen, token, taskId) 三元组幂等动画完成屏障
│   ├── EventBus.ts          # 强类型事件总线（快照分发 + 句柄 alive 存活检查）
│   ├── StateEvaluator.ts    # 基于显式 canMakeProgress 的精确胜负评估器
│   ├── ItemController.ts    # 命令模式道具注册表（支持零侵入扩展新道具）
│   ├── Serializer.ts        # 完整对局状态 JSON 序列化与持久化
│   └── HostAdapter.ts       # 模块化宿主适配接口
├── config/      # 数据驱动关卡配置、主题资源映射与分色供需/无死锁校验器
└── view/        # 7 层 Canvas 渲染管线、逐节点 AnimRegistry 与 WebAudio 合成音效
```

---

## 本地运行与测试

环境要求：Node.js 18+

```bash
# 安装依赖
npm install

# 运行核心逻辑单元测试（Vitest）
npm test

# 启动本地开发服务器
npm run dev

# 类型检查与生产构建
npm run build
```

## License

[MIT](./LICENSE)
