# Diagram Ink 示例

正文跟随 Obsidian 主题；以下图表使用 PlantUML 自身默认样式。

## 时序图

```plantuml
@startuml
participant 借款人
participant 核心
借款人 -> 核心: 发起还款
核心 --> 借款人: 完成
@enduml
```

## 活动图

```puml
@startuml
start
:校验申请;
if (余额充足?) then (是)
  :执行还款;
else (否)
  :拒绝申请;
endif
stop
@enduml
```

## 类图

```uml
@startuml
class 贷款
class 还款
贷款 --> 还款
@enduml
```

## 本地 include

```plantuml
@startuml
!include assets/participants.puml
借款人 -> 核心: 本地资源
@enduml
```

## 作者显式配色

```plantuml
@startuml
skinparam sequenceParticipantBackgroundColor #FEE5B9
A -> B: 显式配色保留
@enduml
```

## 原生内容

- [ ] 原生交互任务

```mermaid
flowchart LR
  A[申请] --> B[完成]
```

$$\sum_{i=1}^n i=\frac{n(n+1)}2$$

<details><summary>展开正文</summary>静态导出保留这里的正文。</details>
