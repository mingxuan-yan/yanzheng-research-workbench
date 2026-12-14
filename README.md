# 研证 VERITHEO · AI 科研工作台

**把一个研究想法变成可复查的实验计划。** 研证面向数理与 AI 方向的初学者，把模型建议、论文原句、实验结果和研究者的取舍保存在同一个项目里。

[**在线体验**](https://veritheo-research.leisurelykestrel2.chatgpt.site/)　·　[**60 秒演示**](docs/assets/veritheo-60s.mp4)　·　[**决赛答辩 PDF**](finals/研证_VERITHEO_决赛答辩PPT.pdf)　·　[**技术与评测**](docs/PORTFOLIO.md)　·　[本地运行](#本地运行)

[![Offline checks](https://github.com/mingxuan-yan/yanzheng-research-workbench/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/mingxuan-yan/yanzheng-research-workbench/actions/workflows/checks.yml)　Python · FastAPI · SQLite · JavaScript · NumPy · Lean 4

## 多做一轮幂迭代，值得吗？

在公开的随机 SVD 案例中，先从 [Halko 等人的论文](output/public-cases/20261023/sources/0909.4061v2.pdf#page=27) 找到 Algorithm 4.4，再固定矩阵、目标秩和采样种子，比较零轮和一轮幂迭代。

[![研证实机操作，设置过采样宽度 8，对比三类矩阵的重构误差与访问次数](docs/assets/rsvd-experiment.jpg)](docs/assets/veritheo-60s.mp4)

在这组慢衰减合成矩阵上，相对 Frobenius 误差中位数从 **0.67639 降到 0.58284**，降幅 **13.83%**。矩阵访问次数也从 **2 次增至 4 次**。因此，下一步计划是固定访问次数，再比较不同采样宽度下的误差与耗时。

[查看 18 次随机运行的 CSV](docs/assets/rsvd-demo.csv) · [查看包含失败记录的组会周报](docs/assets/weekly-example.md) · [查看实验实现](webapp/experiment_worker.py)

## 从论文到组会

| 研究环节 | 工作台如何支持 | 关键实现 |
| --- | --- | --- |
| 明确问题 | 填写目标、算力与时间。通过本地规则或 DeepSeek、千问比较三个候选方向，由研究者选定课题 | [研究流程](webapp/workflow.py) |
| 查证依据 | 检索 arXiv、Crossref，按编号导入论文。保存阅读笔记后，点击引用可回到 PDF 提取文本中的原句 | [原文定位](webapp/literature_service.py) |
| 跟踪进展 | 研究心跳可订阅最多六个方向，按标识符去重，并提示新题录与已有项目或阅读记录的联系 | [研究心跳](webapp/heartbeat_service.py) |
| 复现实验 | 对照原文核对数据、基线、指标与预算。明确区分论文条件、本地补充和待补项，确认清单后执行 | [复现向导](webapp/replication_service.py) |
| 检查推断 | 检查来源与笔记绑定，审阅实验协议，按需运行数值对照、反例和 Lean 4 核验 | [验证流程](webapp/verification_pipeline.py) |
| 修订与汇报 | 根据实测结果预览修订，确认后归档。周报保留失败尝试、问题和下周计划，支持导出 Markdown、LaTeX 与 CSV | [研究周报](webapp/briefing_service.py) |

<details>
<summary>展开查看工作台和论文原文定位</summary>

![工作台的研究简报与流程导航](docs/assets/workbench-home.jpg)

![从公开案例定位到论文第 27 页的 QR 正交化步骤](docs/assets/paper-evidence.jpg)

</details>

## 怎样判断一份模型建议能否采用

**先查出处，再检查推论。** 模型只能在当前项目提供的证据范围内提出建议。工作台记录笔记快照、文件和页文本的 SHA-256、字符区间及原句。接受前重新校验提议和上下文。材料发生变化时，旧建议需要重新审阅。

- **来源检查**　回放两项任务的 9 份千问历史输出。严格校验有 5 份进入待审，规范化可唯一识别的来源编号后有 8 份进入待审。[逐次回放](webapp/competition_data/gate-replay.json)
- **判断检查**　最初通过的 5 份草案在后续专项审阅中均发现待修订的问题。其中一份把 90 组实验写成了 45 组，遗漏了目标秩这一维度。[双维评估](docs/RESEARCH-CASE-EVALUATION.md)
- **反例检查**　在参考 Musco 与 Musco 论文构造的 PCA 反例中，两个方向的谱残差平方均为 18，捕获能量却分别为 18 和 2。项目据此把逐分量方差纳入验收指标。[案例与计算](output/expert-review-evaluation/20261120/CODEX-CASE-REVIEW.md)

结构检查通过率只衡量这批输出能否进入审阅。研究者还需判断原文是否支持论断、指标是否适用、比较是否公平。

## 本地运行

Windows 上使用 Python 3.12，在 PowerShell 中运行以下命令。首次安装依赖需要联网，演示使用独立的临时数据库和预置公开案例，无需模型密钥。

```powershell
git clone https://github.com/mingxuan-yan/yanzheng-research-workbench.git
cd yanzheng-research-workbench
python -m venv webapp/.venv
& .\webapp\.venv\Scripts\python.exe -m pip install -r webapp/requirements.txt
& .\webapp\.venv\Scripts\python.exe -X utf8 -B scripts/start_competition_demo.py
```

浏览器会打开 `/live/`。默认地址为 [127.0.0.1:8108/live/](http://127.0.0.1:8108/live/)，端口被占用时以终端输出为准。选 `p = 8`、`q = 1` 可重跑上面的对照。按 `0` 查看其他案例，按 `Ctrl+C` 停止服务。

- 再次演示可双击 [启动决赛演示.cmd](启动决赛演示.cmd)。[公开案例页](http://127.0.0.1:8108/showcase) 可查看 PCA 反例和独立的历史 QR 对照实验。
- 日常使用可双击 [启动研证网站.cmd](启动研证网站.cmd)。研究数据保存在本机，默认端口为 `8097`。[配置模型、备份和恢复](webapp/README.md)
- 运行时需要仓库中的 `skills/`、`lean/` 和 `output/` 下的公开案例与校验材料。Lean 实机核验另需 [固定工具链](lean/short-lemmas/README.md)。

## 验证与适用范围

本地版面向单人使用。文档阅读支持带文字层的 PDF、TXT 和 Markdown，关键公式应对照原 PDF。内置实验限定于随机 SVD、凸优化、LoRA 秩对照和 Nyström 核近似四类模板，使用本地合成数据。Lean 4 只核验登记引理或受限模板给出的精确命题。尚未开展独立用户效果研究。

<details>
<summary>运行离线测试与环境检查</summary>

以下命令在仓库根目录执行。前端测试需要 Node.js，日常运行无需 Node 构建。

```powershell
$python = '.\webapp\.venv\Scripts\python.exe'
& $python -X utf8 -B scripts/run_tests.py --suite all
& $python -X utf8 -B -m unittest discover -s tests -p test_research_case_evaluation.py
& $python -X utf8 -B -m unittest discover -s deploy/modelscope/tests -p 'test_*.py'
node --test webapp/tests/frontend/*.cjs deploy/modelscope/test_cloud_demo.cjs
& $python -X utf8 -B scripts/check_workbench.py --json
```

</details>

[决赛材料](finals/README.md) · [公开案例档案](output/public-cases/20261023/README.md) · [模型审阅机制](docs/MODEL-VALIDATION-PIPELINE.md) · [历史验收](docs/COMPETITION-ACCEPTANCE-20261201.md) · [部署说明](deploy/modelscope/README.md) · [开发历程](docs/DEVELOPMENT-HISTORY.md)

复旦大学未来智造智能体大赛决赛作品 · 天外来物团队。项目使用 AI 辅助开发。源码尚未指定开源许可证，第三方论文和[素材](webapp/ASSETS.md)归各自权利人所有。