# Summer Azure · CFSM 主题

为 [CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor) 写的一款原创主题，视觉语言是「盛夏晴空 / 仲夏星夜」——淡蓝天空底、白色半透明磨砂卡、青蓝渐变强调色。

> 说明：本主题为独立实现，仅参考同类监控面板的排版气质与配色取向，未包含任何第三方主题的代码或资源。

## 特性

- **双皮肤**：盛夏晴空（浅） / 仲夏星夜（深），可手动切换并记住选择；首次访问跟随 `/api/config` 的 `preferred_theme` 或系统配色。
- **手绘明信片**：总览第一张卡是一张原创矢量插画（2560×1440），点卡或「赏图」全屏观看，切换皮肤时连插画一起换。
- **总览卡**：站点标题、在线节点数、CPU / RAM / 磁盘聚合条、累计与实时流量。
- **节点卡**：国旗、在线状态与运行时长、CPU/RAM/DSK 三条进度、流量配额与归属分组标签、实时上下行、本月流量占比、三网延迟火花线、价格与到期天数。
- **详情抽屉**：点任意节点卡片，右侧滑出完整信息（负载、内存/磁盘明细、网络累计、账单、系统与探针版本、延迟曲线）。
- **纯静态**：只读取 `/api/config` 与 `/api/servers`，不含任何写操作，不需要登录态。
- **零依赖**：无构建步骤、无外部 CDN、无字体下载，字体走系统栈。

## 安装

在面板后台「外观 / 主题」里把主题地址填成**固定到 commit 的 tree 链接**：

```
https://github.com/xzs2564547178/CFSM-Theme-Summer-Azure/tree/e7070f70e934bd5556746494b80c4f6b87a37fd5
```

CFSM 只会从该提交反代 `index.html` 与 `assets/` 两个路径，其余文件一概不加载，所以目录结构必须保持：

```
index.html
assets/azure.css
assets/azure.js
assets/postcard-day.svg
assets/postcard-night.svg
```

## 目录说明

| 路径 | 说明 |
| --- | --- |
| `index.html` | 入口，仅挂载样式与脚本 |
| `assets/azure.css` | 全部样式与两套皮肤的设计令牌 |
| `assets/azure.js` | 数据适配 + 渲染，无框架 |
| `assets/postcard-day.svg` | 盛夏晴空插画（原创 SVG） |
| `assets/postcard-night.svg` | 仲夏星夜插画（原创 SVG） |

`theme-dist` 分支存放发布产物，`main` 分支存放文档。改样式后需要重新发布并更新后台里的 commit 链接。

## 数据口径

| 字段 | 处理方式 |
| --- | --- |
| `last_updated` | 毫秒时间戳，超过 5 分钟视为离线（以本次拉取时间为基准，避免页面久留后全员离线） |
| `ram_*` / `disk_*` | 单位 MB |
| `traffic_limit` | 后台存的是 GB 数值（如 `"1000.0"`），空串表示不限 |
| `net_rx_monthly` / `net_tx_monthly` | 字节，相加作为本月已用流量 |
| `ping[]` / `loss[]` | 最近窗口的点序列，`{ ts, ct, cu, cm, bd, node_1..4 }`，用于绘制火花线 |
| `region` | ISO 两位国家码，转成旗帜 emoji |

## 许可

MIT
