# 数据模块维护入口

先读项目根入口与 [开发准则](../docs/development-principles.md)；Longbridge行情需求只在 [docs/longbridge-data.md](../docs/longbridge-data.md) 维护，多账号与访问台账只在 [docs/longbridge-accounts.md](../docs/longbridge-accounts.md) 维护；List需求以 [docs/list-design.md](../docs/list-design.md) 为准，交互见 [docs/list-interactions.md](../docs/list-interactions.md)，Massive特征范围以 [docs/massive-data.md](../docs/massive-data.md#名单完整特征范围) 为准，Holdings数据需求只在 [docs/schwab.md](../docs/schwab.md) 维护。Alert 需求见 [docs/alert.md](../docs/alert.md)，模块维护另读 [alerts/AGENTS.md](alerts/AGENTS.md)。

Additional Info 的唯一需求见 [docs/additional-info.md](../docs/additional-info.md)，维护模块前另读 [additional_info/AGENTS.md](additional_info/AGENTS.md)。

- `longbridge/`仅含官方SDK入口、多账号访问台账、实时订阅与历史获取/检查；`market.py`组合行情、名单及盘中状态；`massive/pipeline.py`管理Massive准备任务。共享Bar、持久化和OHLC诊断集中在`storage.py`，图表序列与指标缓存集中在`chart_cache.py`，来源包不作为共用工具入口。
- 列表快照发布全局 Quote 健康和逐股报价故障。历史状态只由图表和诊断入口计算，名单刷新不逐股读取历史诊断。Schwab 账户告警读取状态投影，交易网关不参与界面告警。

- 显式 Refresh 与跨日首次分类共用人工状态清理，不重复准备 Ready 数据；清理后 Focus 接受自动淘汰。普通重分类与用户 Refresh 分开，详细边界见 List 设计。
- Workbench 基于 Schwab 账户投影分配盘中监控角色，规则见 [Intraday State](../docs/intraday-state.md)。
- `workspace.py` 管三名单归属、顺序、迁移与同步保存；`list_rules.py` 依据保存的条件计算逐股 Tag 和分类，不请求行情；财报日期由Workbench在当前名单的list_snapshot统一补入，纯日期算子位于features/events.py，不写回行情截面。
- Scan/Monitor 的 Focus Release 共用现有名单移动及重新分类。自动报警暂停与撤回由 AlertEngine 负责，交易网关保持独立。
- 手动与 Alert 移入 Focus 共用 [统一入选规则](../docs/list-design.md#统一移入-focus)；不继承来源 Tag/人工 section，不由 Alert 另写分类逻辑。
- `preferences.py` 向前端提供 `filter-catalog.json`；条件由前端目录生成，后端原样保存，不重复增加条件字段/规则格式校验。Tag 的 `role` 决定用途，名称可以改。
- 完整实时行情只含Focus与独立Holdings；Scan/Monitor始终为完整Discover/Excluded保留Quote-only订阅，切模式不退订。Daily 仍读 Massive，不授权其 Trade/candle 或 Alert。Quote开启Overnight，统一latest按timestamp选价，来源直接保留trade_session，无新价保留最后值；范围只在 Longbridge 数据要求维护。
- Longbridge SDK 保留当天原生周期序列，ChartCache统一叠加官方closed，并从 30m 派生常规图表接口的整点 1h。1h 复用 30m 的调度与历史状态，仅存内存。盘中量比消费原生分钟序列。同日恢复用SQLite成功批次和最新官方closed判断缺口，刷新/恢复期间保留有效显示。接口与生命周期见Longbridge数据要求。
- 候选、当日人工 Discover、Focus 和有效 Hidden 计算完整特征。只继承 Focus 和有效 Hidden；机器 Excluded 为当天候选的派生结果，不保存成员身份。Focus 仍每日自动淘汰；已非候选的淘汰成员直接退出。Hidden 七个自然日内跳过分类；到期非候选退出。新进入 section 的成员在队首。
- 日分类改动使用 `tests/test_list_rules.py` 的现有真实截面/名单及真实 SQLite 做定向验证；不为此连接真实券商或建立 Mock。

- Schwab 账户与交易 的唯一规范为 [docs/schwab.md](../docs/schwab.md)。schwab_backend.py 维护原交易内核；schwab.py 提供原生账户/订单、低频历史并组合明确的固定卖出流程；schwab_history.py 只做带订单号的正股/ETF成交、轮次和FIFO展示派生，失败不阻塞核心持仓；chart_cache.py/Workbench 只从现有图表、Quote 与交易日历提供参考，网关保留固定 Stop 数量/延迟参数和单次写入，不增加写重试。Workbench组合Scan/Monitor、行情与Schwab生命周期；认证、内存、恢复及网关协议维护于 [docs/schwab-backend.md](../docs/schwab-backend.md)，定向测试位于 tests/test_schwab_backend.py、tests/test_schwab.py、tests/test_trade_strategies.py、tests/test_schwab_history.py；金融写入只做离线协议验证，实际券商新能力由本人测试。

- 全局Scan基础门槛只维护于`config/scan.json`，MDV20共用turnover中位数算子；Tag不含Market基础条件。后端凭证统一使用本机`config/credentials.json`，不进入Git或UI。小型展示阈值就近维护为前端常量；规则和职责见对应唯一文档。
