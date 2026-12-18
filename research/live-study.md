# 反向跳舞实验记录 · 轨迹识别与现场演奏

## 问题与方法

我们想让舞者掌握音符的起止。只靠手腕高度，画圈、挥手和抬手都会跨过相同的音区。只靠最后一帧的动作标签，头、胸、胯之间的时间差又会丢失。

- [Caramiaux 等，Adaptive Gesture Recognition with Variation Estimation](https://baptistecaramiaux.com/pdfs/caramiaux2015adaptive.pdf) 把手势识别和运动变化量放在一起研究。这里借用这种分工，身体 Wave 用头、肩、髋依次到达的阶段和关节累计位移驱动乐句，没有复现论文的粒子滤波模型。
- [Casiez 等，1€ Filter](https://gery.casiez.net/1euro/) 支持随速度调节平滑程度。普通高度沿用该滤波器，两腕接近等高时保留当前控制手。前后甩腕只读同一帧的深度，在近静止、深度反复换向时估计抖动。光流更新不会重复推进深度阶段。
- [Hunt 等，The importance of Parameter Mapping in Electronic Instrument Design](https://nime.org/proc/nime2002_hunt/) 讨论传感输入与乐器参数之间的映射。这里把连续运动用于力度、明暗、声像和读谱进度，把明确的起手、转折、收尾用于发声。旋律和弦乐共享[萨蒂《第一号裸体舞曲》作曲家自印谱](https://imslp.org/wiki/3_Gymnop%C3%A9dies_(Satie,_Erik)#Scores)的开头材料。
- [McPherson 等，Action-Sound Latency](https://nime.org/proc/nime2016_mcpherson/) 提醒我们区分识别耗时与端到端延迟。网页在模型返回时立刻送出修正后的骨架，等待模型时仍用光流。界面的推理毫秒数不含摄像头曝光、音频设备缓冲和扬声器延迟。

## 用真人骨架回放

对照版本为 [912d511](https://github.com/Jemma-Kong/reverse-dance/commit/912d511)。两个版本按同一时间表调用实际的 `describe` 和 `BodyController.update`。用 13 个共有骨架点投影到 4∶3 画幅，Kinect 头部近似鼻尖，手腕按腕点定位，未补造手指。UTD 按 30 Hz、MSR 按 15 Hz 回放，后者为实验假设。末尾保留 0.2 秒静止，便于识别制动。保留所有片段，缺失整帧时跳过该帧。

| 数据集 | 训练人员编号 | 验证 | 测试 | 画圈标签 | 挥手标签 |
| --- | --- | --- | --- | --- | --- |
| [UTD-MHAD，Chen 等](https://personal.utdallas.edu/~kehtar/UTD-MHAD.html) | 1–5 | 6 | 7、8 | 9、10 | 3 |
| [MSR Action3D，Li 等](https://sites.google.com/view/wanqingli/data-sets/msr-action3d) | 1、3、5、7、9 | 8 | 2、4、6、10 | 9 | 1、2、11 |

共 1,428 段，其中 831 段训练，167 段验证，430 段测试。MSR [动作序号表](https://wangjiangb.github.io/my_data.html)中包括高位挥手、横向挥手、双手挥手。它们只能粗略检验手臂轨迹，不能标定舞蹈动作。

画圈候选至少 7 个移动点和 300 毫秒，先检查椭圆包围框、闭合和累计绕角，再用 11 个特征判断。横向挥手单独找连续转向，使用 9 个特征，包含手腕高度、肘腕相对位置和上下运动占比。两者均用片段类别给候选弱标注，每段的候选总权重相同。标准化后的逻辑回归系数折回原始单位，验证集按整段最高分的 F1 选阈值。网页直接做乘加，运行时不需要 Python。竖向手臂起伏、肘到腕的传递、身体 Wave 和甩腕保留时序规则。

### 回放结果

一次片段出现至少一次目标事件记为命中，同一段里的额外事件不重复计数。表中挥手按任何 `wave` 手臂事件统计。误报指其余动作标签中也出现该事件的片段。统计在声音保护和混音之前。

| 测试内容 | 旧版 | 本版 |
| --- | ---: | ---: |
| 画圈命中 | 7 / 28 | 22 / 28 |
| 非画圈片段中触发画圈 | 5 / 402 | 3 / 402 |
| 画圈 F1 | 0.350 | 0.830 |
| 挥手命中 | 6 / 38 | 19 / 38 |
| 非挥手片段中触发手臂 Wave | 19 / 392 | 10 / 392 |
| 挥手 F1 | 0.190 | 0.567 |

UTD 画圈命中 13/16，MSR 为 9/12。挥手的 19 次命中全部在 MSR，UTD 的 8 段全部漏掉，短促小幅挥手是薄弱项。另有 6 段画圈同时触发过其他动作。测试人员未参与训练与阈值选择，开发期间看过中间版本的测试汇总，之后继续修改了规则。这是一组工程回归数据。用于课程研究时应再用新舞者做一次盲测。

这两套骨架都已经过深度摄像机处理。回放跳过摄像头、MediaPipe 估计、多人分配以及音频输出。没有前后甩腕、舞蹈前 Wave、侧 Wave 的真人标签，不能把这些数字当成现场准确率。腕点与肘点的相对移动也可能来自推手、投球等动作。

## 复测步骤

用仓库外的目录存放数据。下载 [UTD 骨架压缩包](https://personal.utdallas.edu/~kehtar/UTD-MAD/Skeleton.zip)，本地命名为 `utd.zip`。将 [MSR 世界坐标骨架文本](https://github.com/Ziqi-Yang/msrData_visualization/tree/a2cb48147d18b0ad27a487987a657e23baf4748d) 中的 567 个 `a*_s*_e*_skeleton3D.txt` 放在同一目录顶层。原始数据与中间轨迹均不随网页分发。实验使用 Python 3.12、NumPy、SciPy、scikit-learn 1.7.1 和 Node 24。

```powershell
$d = 'D:\motion-study'
python research/motion-data.py $d
foreach ($task in 'circle','sweep') {
  foreach ($part in 'train','val') {
    node research/replay.mjs $d $part . $task
  }
}
python research/train-circle.py $d --write
python research/train-circle.py $d --sweep --write
node research/replay.mjs $d val . current
node research/replay.mjs $d test . current
```

用 `git archive --format=zip -o "$d/before.zip" 912d511` 和 `Expand-Archive -LiteralPath "$d/before.zip" -DestinationPath "$d/before"` 获取旧版源码，运行 `node research/replay.mjs $d test "$d/before" old`。复测现有模型时可以跳过训练步骤。表格中的 hits 是画圈命中，errors 是画圈误报，arm 是挥手命中，nonWave 是其余片段中触发手臂 Wave 的数量。

## 声音、摄像头与验收

- `node research/satie-test.mjs` 检查实时读谱、停住不加音、不同高度和幅度、同伴换和声、每位舞者甩腕灵敏度。另有 `body-wave-test.mjs` 与 `wrist-test.mjs` 的合成轨迹正反例。默认曲风下，允许速度过快时略去相邻的装饰音。
- 用同一组 40 毫秒采样的模拟前 Wave 测试快、慢、中途停 1.2 秒三种输入。离线 Web Audio 渲染 14 秒，使用网页内置采样。钢琴起音由 30 次降至 15 次，第三次停顿中没有新增琴键。此处统计钢琴声部，未把换和声时的弦乐淡入算作钢琴。起音数量只衡量疏密，审美仍需舞者盲听。
- Windows Chrome 与 Edge 通过虚拟摄像头测试网页加载、音色切换、单人和双人检测启动、停止释放流、320 至 1050 像素宽度布局。另将三组模拟姿态送入 Chrome 的舞台程序，检查提示、和声变化及音频节点起奏。没有真人上镜，也没有在实体 iPhone 上验收。
- 现场建议按舞者划分测试，分别做前 Wave、侧 Wave、手臂 Wave、左右手前后甩、画圈。每项做快慢各 5 次，穿插抬手、走路、扶眼镜和静止。按动作记录漏检、额外触发、错方向、是否在动作完成前被别的声部打断。再对同一动作做顺序随机的两种曲风试听，分别评价跟手感、连贯性和音色辨识度。
