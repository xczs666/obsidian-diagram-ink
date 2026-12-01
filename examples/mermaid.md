# Mermaid 原生融合与文字编辑

阅读模式双击文字，Enter 换行，⌘Enter 提交；单击图表放大，空格切换适应与此前浏览状态。提交/换行按键可在设置中修改。

```mermaid
flowchart LR
A[申请还款] -->|校验通过| B[执行扣款]
B --> C[更新账单]
```

```mermaid
sequenceDiagram
participant A as 借款人
participant B as 核心
alt 余额充足
A->>B: 发起还款
B-->>A: 处理成功
else 余额不足
B-->>A: 提示原因
end
```

```mermaid
sankey-beta
申请,受理,10
受理,完成,8
受理,拒绝,2
```

```mermaid
---
title: 贷款处理概览
---
info
```

Sankey 节点名称会同步修改全部关联引用，数值为生成内容。Info 的标题可编辑，渲染器版本号通过源码入口查看，不能作为文字字段回写。
