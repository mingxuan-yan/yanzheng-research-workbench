# 研证 VERITHEO · 工程设计与实测

[项目首页](../README.md) · [在线体验](https://veritheo-research.leisurelykestrel2.chatgpt.site/) · [60 秒演示](assets/veritheo-60s.mp4) · [自动化检查](https://github.com/mingxuan-yan/yanzheng-research-workbench/actions/workflows/checks.yml)

研证围绕一个实际问题设计。面对一份 AI 给出的研究计划，研究者如何找回每个判断的原始依据，发现无法执行的条件，并保留修订理由？

## 一条提议如何进入研究计划

1. **规划。** [工作流](../webapp/workflow.py)读取方向探索和文献检索两份 Skill 规则。模型适配器将研究简报、可用题录、已确认笔记与实验摘要组织为受约束的请求。研究者可以使用本地规则离线体验。
2. **追溯。** [文献服务](../webapp/literature_service.py)保存文件指纹、分页文本指纹、页码与 Unicode 字符区间。支持或限制某个判断的引用绑定到具体笔记。上传原件、确认阅读、认可推论分别记录。
3. **审阅。** [模型验证](../webapp/verification_pipeline.py)检查结构、来源和原文位置。[接受入口](../webapp/workflow.py)重新计算上下文指纹并比对提议，阻止过期建议覆盖当前计划。研究者接受修订后仍可独立选择方向。
4. **执行。** [复现向导](../webapp/replication_service.py)将原句、本地设置和缺失条件分列。研究者确认配置后，固定 NumPy 子进程计算误差和成本。协议规则提供风险提示，Lean 4 可按需核验具体的形式命题。
5. **留档。** [SQLite 存储层](../webapp/storage.py)在短事务中更新项目与原件，网络请求和实验放在写事务之外。[周报模块](../webapp/briefing_service.py)把实验、失败记录和后续问题绑定到可追溯的记录。

## 如何复核演示中的数字

### 幂迭代和计算代价

在本机演示中打开随机 SVD 案例，检查固定版本论文的第 26、27 页，在参数实验中选择 `p = 8`、`q = 1`。实验对照组为 `q = 0`，矩阵为 120 × 80、目标秩为 8，数据种子为 `20261016`。三类合成谱、两种迭代次数、每组 3 个采样种子，共 18 次随机运行，另测 9 次精确基线。

以下脚本使用 Python 标准库，从仓库根目录读取[现场实验记录](assets/rsvd-demo.csv)，复算慢衰减谱上的相对 Frobenius 误差中位数。

```python
import csv
from statistics import median

with open("docs/assets/rsvd-demo.csv", encoding="utf-8-sig", newline="") as source:
    rows = [row for row in csv.DictReader(source) if row["dataset_id"] == "slow_decay"]

errors = []
for q in ("0", "1"):
    group = [r for r in rows if r["q"] == q and r["p"] == "8"]
    errors.append(median(float(r["relative_error"]) for r in group))
    print(q, round(errors[-1], 5), group[0]["matrix_passes"])
print(f"{1 - errors[1] / errors[0]:.2%}")
```

输出对应 `0.67639 → 0.58284`、`2 → 4` 次矩阵访问、误差下降 `13.83%`。数据仅覆盖这批固定矩阵和种子。由于访问次数增加，还需要另做同预算比较。

### 不同验证回答不同问题

| 问题 | 数据和结论 | 可复查材料 |
| --- | --- | --- |
| 两种 QR 策略在本轮实验中是否有明显精度差异？ | 3 类谱 × 2 个目标秩 × 3 个幂次数 × 5 个采样种子，共 90 组配对。每种策略重复 3 次，共 540 次。双精度合成矩阵上的谱残差比最大绝对差约 2.44 × 10⁻¹⁵ | [180 行汇总](../webapp/competition_data/results.csv) · [运行参数和指纹](../webapp/competition_data/run.json) |
| 仅看重构残差能否评价 PCA 方向？ | 自构造中心化矩阵的两个方向都有最优谱残差，捕获能量却相差 9 倍。验收因此增加逐分量方差 | [反例和审阅决定](../output/expert-review-evaluation/20261120/CODEX-CASE-REVIEW.md) |
| 数值检验能覆盖哪些条件？ | 两阶段低秩近似的 18 个数值实例均满足所列上界。Lean 固定引理仅覆盖给定前提下的整数上界合成 | [任务 C 的实验和审阅](competition-case-c-20261201.json) |
| 实验总数是否写对？ | 演示另设一道计数题，四个因子均为 3。Lean 驳回 45，通过 81。两条结果都保留在周报中 | [参数模板](../webapp/lean_sketch_service.py) · [周报示例](assets/weekly-example.md) |

## 这套检查还会漏掉什么

回放同一批历史提议，严格检查、仅规范化正文标号、进一步消歧结构化来源编号三个阶段，分别有 5、6、8 份通过，共 9 份。可用 [离线回放脚本](../scripts/replay_competition_calls.py) 重建每次请求当时可用的论文和笔记。

结构与来源检查通过后，仍可能出现数学条件不可达、指标选错或预算不公平等问题。例如，模型把相对谱残差上限定为 1%，但约定的平台谱有 25 个奇异值同为 1，最佳秩 10 近似的相对谱残差仍为 1。这个问题由[专项审阅](RESEARCH-CASE-EVALUATION.md)发现。当前静态规则只覆盖部分已知表述，零告警仍需复核。

[公开论文案例](../output/public-cases/20261023/README.md) · [模型验证机制](MODEL-VALIDATION-PIPELINE.md) · [本机运行与数据范围](../webapp/README.md)