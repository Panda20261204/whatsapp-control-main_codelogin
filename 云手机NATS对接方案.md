# 云手机管理系统 NATS 对接方案

## 1. 目标

本系统需要与一个或多个第三方云手机管理系统对接。对接采用 NATS 作为消息中间件，主系统负责业务、任务、权限和数据管理，第三方系统负责云手机设备控制和状态上报。

> 最新字段规则：`provider` 只出现在 NATS Subject 中，用于区分平台；`containerNumber` 只出现在 Subject 中，用于容器路由；JSON 请求和事件回传禁止 `provider`、`containerNumber`、`deviceId`，设备标识只使用 `serialNumber`。

方案需要支持：

- 云手机设备自动同步
- 设备在线、离线状态同步
- 容器编号同步
- 开机、关机等设备控制
- 注册任务下发与进度回传
- 后续扩展其他云手机平台

## 2. 设备唯一标识

云手机管理系统传入的设备序列号是唯一标识。系统内部 MongoDB 的 `_id` 可以继续保留作为数据库技术字段；业务接口、NATS 消息和第三方对接统一使用 `serialNumber`，不再使用 `deviceId`。

如果序列号确认全局唯一，数据库建立以下唯一索引：

```text
serial_number 唯一
```

不再额外维护 `externalDeviceId`。

## 3. 总体架构

```text
┌──────────────┐
│    前端      │
└──────┬───────┘
       │ HTTP
┌──────▼───────┐
│   主系统 API  │
│  业务/任务/权限 │
└──────┬───────┘
       │ 独立云手机 NATS
┌──────▼────────────┐
│ 云手机适配器       │
│ provider-adapter  │
└──────┬────────────┘
       │ 第三方协议/API
┌──────▼────────────┐
│ 第三方云手机系统   │
└───────────────────┘
```

主系统不直接编写厂商差异逻辑。每个第三方平台使用独立适配器，通过统一 NATS 协议接入。

云手机 NATS 与现有协议服 NATS 完全隔离：

- `nats_url` 仅用于现有协议服、账号和消息业务。
- `cloudphone_nats_url` 仅用于云手机系统设备同步和控制。
- 两个 NATS 使用独立连接、独立认证信息和独立 Subject 权限。
- 云手机 NATS 断开时，不影响现有协议服和账号管理功能。
- 现有协议服 NATS 断开时，不影响云手机状态同步连接的重连机制。

新增平台时只需要新增适配器，不需要修改注册任务和云手机管理的业务逻辑。

## 4. 设备数据模型

`cloud_devices` 建议包含以下字段：

```json
{
  "serialNumber": "ABC123456",
  "deviceStatus": "online",
  "webStatus": "unlinked",
  "agentStatus": "online",
  "registrationStatus": "unregistered",
  "capabilities": ["power", "screenshot", "register"],
  "lastSeenAt": "2026-12-05T12:00:00Z",
  "createdAt": "2026-12-05T12:00:00Z",
  "updatedAt": "2026-12-05T12:00:00Z"
}
```

状态需要区分：

| 字段 | 含义 |
|---|---|
| `deviceStatus` | 云手机自身开机、关机状态 |
| `webStatus` | WS 网页关联状态，只允许 `unlinked`（未关联）或 `linked`（已关联） |
| `agentStatus` | 云手机适配器或客户端连接状态 |
| `registrationStatus` | WhatsApp 是否完成注册 |

不要将以上状态合并成一个字段。

## 5. NATS Subject 规划

Subject 统一使用 `cloudphone.v1.{provider}.{direction}.{containerNumber}...`，其中 `provider` 区分云手机平台，`containerNumber` 区分容器；两者都不放入 JSON 消息内容。

以下 Subject 全部属于独立的云手机 NATS 集群，不使用现有协议服 NATS。

统一使用 `cloudphone.v1.{provider}` 前缀。下发命令 Subject 中的 `{provider}` 表示平台标识，`{containerNumber}` 表示容器编号。真机养号消息只订阅到容器级别，设备序列号通过 payload 携带且允许为空。

### 5.1 设备命令

```text
cloudphone.v1.{provider}.cmd.{containerNumber}.device.power.set
cloudphone.v1.{provider}.cmd.{containerNumber}.device.refresh
cloudphone.v1.{provider}.cmd.{containerNumber}.device.screenshot
cloudphone.v1.{provider}.cmd.{containerNumber}.device.register.start
cloudphone.v1.{provider}.cmd.{containerNumber}.device.register.stop
cloudphone.v1.{provider}.cmd.{containerNumber}.device.ws.link.code
cloudphone.v1.{provider}.cmd.{containerNumber}.message.send
```

示例：

```text
cloudphone.v1.{provider}.cmd.rent-phone.device.power.set
```

### 5.2 设备事件

```text
cloudphone.v1.{provider}.event.{containerNumber}.device.discovered
cloudphone.v1.{provider}.event.{containerNumber}.device.updated
cloudphone.v1.{provider}.event.{containerNumber}.device.status.batch
cloudphone.v1.{provider}.event.{containerNumber}.device.web-status
cloudphone.v1.{provider}.event.{containerNumber}.device.deleted
```

### 5.3 任务事件

```text
cloudphone.v1.{provider}.event.{containerNumber}.task.accepted
cloudphone.v1.{provider}.event.{containerNumber}.task.progress
cloudphone.v1.{provider}.event.{containerNumber}.task.completed
cloudphone.v1.{provider}.event.{containerNumber}.task.failed
```

### 5.4 消息事件

```text
cloudphone.v1.{provider}.event.{containerNumber}.message.accepted
cloudphone.v1.{provider}.event.{containerNumber}.message.sent
cloudphone.v1.{provider}.event.{containerNumber}.message.failed
```

## 6. 统一消息格式

所有命令和事件使用统一消息 Envelope。

```json
{
  "messageId": "msg-uuid",
  "requestId": "req-uuid",
  "eventId": "event-uuid",
  "type": "device.power.set",
  "version": 1,
  "serialNumber": "ABC123456",
  "timestamp": "2026-12-05T12:00:00Z",
  "ttl": 30000,
  "retry": 0,
  "payload": {
    "status": "online"
  }
}
```

字段说明：

| 字段 | 说明 |
|---|---|
| `messageId` | 当前消息唯一 ID |
| `requestId` | 同一请求链路的 ID |
| `eventId` | 事件唯一 ID |
| `type` | 消息类型 |
| `version` | 消息协议版本 |
| `serialNumber` | 设备序列号 |
| `ttl` | 消息有效期，单位毫秒 |
| `retry` | 当前重试次数 |
| `payload` | 业务数据 |

## 7. 设备发现与同步

第三方适配器连接后，主动发布设备发现事件：

```text
cloudphone.v1.{provider}.event.rent-phone.device.discovered
```

消息示例：

```json
{
  "messageId": "msg-001",
  "eventId": "event-001",
  "type": "device.discovered",
  "version": 1,
  "serialNumber": "ABC123456",
  "timestamp": "2026-12-05T12:00:00Z",
  "payload": {
    "deviceStatus": "online",
    "webStatus": "unlinked",
    "agentStatus": "online",
    "capabilities": [
      "power",
      "screenshot",
      "register"
    ]
  }
}
```

主系统收到事件后执行 Upsert：

1. 根据 `serialNumber` 查找设备。
2. 不存在则自动新增。
3. 已存在则更新容器编号、状态、能力和最后在线时间。
4. 如果长时间没有心跳，标记设备离线。
5. 收到删除事件时建议标记为 `removed`，不要直接物理删除。

## 8. 心跳与状态同步

适配器建议每 10～30 秒发布一次状态事件：

```text
cloudphone.v1.{provider}.event.{containerNumber}.device.status.batch
```

消息示例：

```json
{
  "type": "device.status.batch",
  "version": 1,
  "timestamp": "2026-12-05T12:00:00Z",
  "payload": {
    "syncId": "sync-001",
    "scope": "container",
    "reportedAt": "2026-12-05T12:00:00Z",
    "devices": [
      {
        "serialNumber": "ABC123456",
        "whatsappNumber": "5511999999999",
        "wsStatus": "appealing",
        "appealAt": "2026-12-05T11:55:00Z",
        "deviceStatus": "online",
        "webStatus": "unlinked",
        "agentStatus": "online",
        "lastSeenAt": "2026-12-05T12:00:00Z"
      },
      {
        "serialNumber": "ABC123457",
        "whatsappNumber": "",
        "deviceStatus": "offline",
        "webStatus": "unlinked",
        "agentStatus": "online",
        "lastSeenAt": "2026-12-05T12:00:00Z"
      }
    ]
  }
}
```

建议规则：

- 云手机系统按容器或平台周期性批量推送状态，建议每 10～30 秒一次。
- `scope=container` 表示只同步指定容器；`scope=provider` 表示同步整个云手机平台。
- 主系统按 `syncId` 做批次幂等，重复批次不重复处理。
- 批量消息中的设备执行批量 Upsert，避免逐台调用数据库。
- 申诉提交后等待结果时，上报 `wsStatus: "appealing"`（申诉中），以及 RFC3339 格式的 `appealAt`（最近一次实际提交申诉的时间）。`appealAt` 为空或未传时，主系统保留已记录的时间。申诉处理完成后，通过同一事件上报实际 WS 状态。
- 如果某个容器的完整批次中没有某台设备，可根据协议约定将其标记为离线或待确认，不直接删除。
- 30 秒未收到对应容器状态批次：标记为疑似离线。
- 90 秒未收到对应容器状态批次：正式标记为离线。
- 状态更新必须使用 `reportedAt`，旧批次不能覆盖新批次。

单设备状态事件只用于以下场景：

- 设备状态即时变化通知
- 设备异常告警
- 批量同步之外的人工操作结果

正常状态同步不再逐台发送消息。

## 8.1 容器在线容量限制

当前单个容器最多同时保持 5 台云手机在线，但在线配额由第三方云手机系统主动推送，主系统不维护固定配额配置。

云手机系统是容器配额的权威来源，主系统只负责接收、缓存、展示和使用配额信息。

在线数量统计条件：

```text
containerNumber = 当前容器
AND deviceStatus = online
```

建议规则：

1. 云手机状态事件到达时，主系统重新统计该容器在线设备数。
2. 已达到云手机系统推送的在线上限时，新的开机请求不能直接执行，应返回 `CONTAINER_ONLINE_LIMIT`。
3. 超出的开机请求进入等待队列，等待其他设备离线后再执行。
4. 注册任务调度时，单个容器的并发设备数不得超过 5 台。
5. 如果第三方平台主动上报超过 5 台在线，主系统不强制关机，但应记录告警并阻止继续上线。
6. 容器容量变更后，由云手机系统重新推送，不需要修改主系统配置或前端代码。

开机命令在主系统侧需要先执行配额检查：

```text
查询容器在线数量
    ↓
在线数量 < 云手机系统推送的上限：允许发送 power.set
在线数量 >= 云手机系统推送的上限：拒绝或进入等待队列
```

建议错误响应：

```json
{
  "success": false,
  "code": "CONTAINER_ONLINE_LIMIT",
  "message": "当前容器最多允许 5 台云手机在线",
  "data": {
    "onlineCount": 5,
    "onlineLimit": 5
  }
}
```

### 8.1.1 容器配额推送事件

Subject（按容器和设备精确路由）：

```text
cloudphone.v1.{provider}.event.{containerNumber}.container.capacity
```

消息示例：

```json
{
  "type": "container.capacity",
  "version": 1,
  "timestamp": "2026-12-05T12:00:00Z",
  "payload": {
    "onlineCount": 3,
    "onlineLimit": 5,
    "availableSlots": 2,
    "reportedAt": "2026-12-05T12:00:00Z"
  }
}
```

主系统收到事件后：

1. 按 `provider + containerNumber` 更新容器配额缓存。
2. 记录 `onlineCount`、`onlineLimit` 和 `availableSlots`。
3. 更新设备管理页面的容器在线容量显示。
4. 开机或注册任务调度前读取最新配额。
5. 配额消息过期或长时间未收到时，禁止继续新增上线任务，并提示配额状态未知。

设备管理页面可以显示云手机系统推送的容量：

```text
container-001    3 / 5 在线
container-002    5 / 5 在线
```

## 9. 设备控制接口

### 9.1 开机或关机

Subject（按容器路由）：

```text
cloudphone.v1.{provider}.cmd.{containerNumber}.device.power.set
```

请求：

```json
{
  "type": "device.power.set",
  "version": 1,
  "requestId": "req-001",
  "payload": {
    "status": "online"
  }
}
```

响应：

```json
{
  "requestId": "req-001",
  "success": true,
  "code": "OK",
  "message": "设备已开机",
  "data": {
    "deviceStatus": "online"
  }
}
```

开机、关机、刷新状态等短操作使用 NATS Request/Reply。

## 10. 注册任务对接

注册任务建议采用异步模式：

```text
主系统创建任务
    ↓
RentWS 租用号码
    ↓
NATS 下发 register.start
    ↓
适配器返回 accepted
    ↓
适配器持续回传 progress
    ↓
主系统获取 OTP
    ↓
适配器完成注册
    ↓
回传 completed 或 failed
```

## 10.1 消息发送

消息发送由本系统发起，云手机系统通过独立 NATS 接收并执行发送请求。发送请求至少包含：

- `senderNumber`：发送方号码
- `receiverNumber`：接收方号码
- `content`：消息内容

Subject：

```text
cloudphone.v1.{provider}.cmd.{containerNumber}.message.send
```

请求示例：

```json
{
  "messageId": "msg-send-001",
  "requestId": "req-send-001",
  "type": "message.send",
  "version": 1,
  "timestamp": "2026-12-05T12:00:00Z",
  "payload": {
    "senderNumber": "5511999999999",
    "receiverNumber": "5511888888888",
    "content": "您好，这是一条测试消息",
    "messageType": "text",
    "taskId": "task-001",
    "serialNumber": "ABC123456"
  }
}
```

真机养号发送时，本系统根据发送方账号绑定的容器生成上述 Subject。其中 `{containerNumber}` 只出现在 Subject 中，不重复放入请求内容。设备序列号只通过请求 payload 的 `serialNumber` 携带，允许为空。

字段规则：

| 字段 | 必填 | 说明 |
|---|---|---|
| `senderNumber` | 是 | 发送方 WhatsApp 号码 |
| `receiverNumber` | 是 | 接收方 WhatsApp 号码 |
| `content` | 是 | 文本消息内容 |
| `messageType` | 否 | 默认 `text`，后续可扩展图片、文件等类型 |
| `serialNumber` | 否 | 唯一的云手机设备序列号；为空时由云手机系统根据发送方号码和容器路由 |

本系统发布 `message.send` 后，云手机适配器先通过 NATS Request/Reply 返回接收确认 `accepted`，该确认只表示请求已进入云手机系统队列，不代表消息已经发送成功：

```json
{
  "requestId": "req-send-001",
  "success": true,
  "code": "ACCEPTED",
  "data": {
    "messageId": "msg-send-001",
    "senderNumber": "5511999999999",
    "receiverNumber": "5511888888888",
    "status": "queued"
  }
}
```

云手机系统执行发送后，必须通过独立 NATS 事件把最终结果回传给本系统：

```text
cloudphone.v1.{provider}.event.{containerNumber}.message.sent
cloudphone.v1.{provider}.event.{containerNumber}.message.failed
```

本系统订阅以上事件，并根据 `messageId`、`requestId` 更新消息状态。云手机系统不得只返回 accepted 后结束，必须在实际发送成功或失败后回传最终事件。

真机养号特别规则：

- `message.accepted`/`accepted` 只表示消息进入云手机队列，不代表发送成功。
- 本系统只以 `message.sent` 作为真机消息发送成功，以 `message.failed` 作为失败；不再使用协议服的 `read` 回执判断真机发送结果。
- 真机养号只有在养号账号和新号账号双方各自存在至少一条实际发送成功的聊天内容时，才认定为双向好友；单向发送、排队中或失败消息均不能建立双向好友关系。
- 云手机必须回传最终 `message.sent` 或 `message.failed` 事件，事件应携带 `messageId`（允许放在顶层或 `payload` 中）和失败原因（失败时）。

订阅主题中文说明：

| Subject | 中文说明 |
|---|---|
| `cloudphone.v1.{provider}.event.{containerNumber}.device.status.batch` | 接收云手机批量设备状态和最后在线时间。 |
| `cloudphone.v1.{provider}.event.{containerNumber}.container.capacity` | 接收第三方主动推送的容器在线配额。 |
| `cloudphone.v1.{provider}.event.{containerNumber}.task.accepted` | 接收注册任务已进入云手机队列的确认。 |
| `cloudphone.v1.{provider}.event.{containerNumber}.task.progress` | 接收注册任务进度。 |
| `cloudphone.v1.{provider}.event.{containerNumber}.task.completed` | 接收注册成功结果。 |
| `cloudphone.v1.{provider}.event.{containerNumber}.task.failed` | 接收注册失败结果和错误原因。 |
| `cloudphone.v1.{provider}.event.{containerNumber}.message.sent` | 接收消息实际发送成功结果。 |
| `cloudphone.v1.{provider}.event.{containerNumber}.message.failed` | 接收消息发送失败结果。 |
| `cloudphone.v1.{provider}.req.{containerNumber}.otp.get` | 接收云手机发起的 OTP 请求。 |

成功事件：

```json
{
  "type": "message.sent",
  "version": 1,
  "payload": {
    "messageId": "msg-send-001",
    "requestId": "req-send-001",
    "senderNumber": "5511999999999",
    "receiverNumber": "5511888888888",
    "content": "您好，这是一条测试消息",
    "status": "sent",
    "sentAt": "2026-12-05T12:00:05Z"
  }
}
```

失败事件需要包含：

```json
{
  "type": "message.failed",
  "version": 1,
  "messageId": "msg-send-001",
  "requestId": "req-send-001",
  "payload": {
    "senderNumber": "5511999999999",
    "receiverNumber": "5511888888888",
    "content": "您好，这是一条测试消息",
    "status": "failed",
    "errorCode": "SENDER_OFFLINE",
    "errorMessage": "发送方号码当前不在线",
    "failedAt": "2026-12-05T12:00:05Z"
  }
}
```

消息发送同样使用 `messageId` 和 `requestId` 做幂等，避免 NATS 重试造成重复发送。

### 10.1 开始注册

Subject：

```text
cloudphone.v1.{provider}.cmd.{containerNumber}.device.register.start
```

请求示例：

```json
{
  "type": "device.register.start",
  "version": 1,
  "requestId": "req-register-001",
  "payload": {
    "taskId": "task-001",
    "detailId": "detail-001",
    "phoneNumber": "+5511999999999",
    "country": "BR",
    "app": "whatsapp"
  }
}
```

### 10.2 任务进度

```text
cloudphone.v1.{provider}.event.{containerNumber}.task.progress
```

```json
{
  "type": "task.progress",
  "version": 1,
  "payload": {
    "taskId": "task-001",
    "detailId": "detail-001",
    "status": "running",
    "step": "waiting_otp",
    "progress": 60,
    "message": "等待短信验证码"
  }
}
```

任务步骤建议统一为：

```text
queued
powering_on
opening_app
input_phone
waiting_otp
input_otp
completed
failed
```

## 11. NATS JetStream

当前 Docker 中的 NATS 已启用 JetStream。业务消息建议使用 JetStream 持久化。

### 11.1 Stream

```text
CLOUDPHONE_COMMANDS
Subjects: cloudphone.v1.{provider}.cmd.>

CLOUDPHONE_EVENTS
Subjects: cloudphone.v1.{provider}.event.>
```

### 11.2 Consumer

```text
cloudphone-main
cloudphone-adapter-{containerNumber}
cloudphone-task-worker
```

建议配置：

- `AckPolicy: AckExplicit`
- `MaxDeliver: 5`
- `AckWait: 30s`
- 业务消息保留 1～7 天
- 失败消息进入死信队列

死信主题：

```text
cloudphone.v1.dlq.>
```

## 12. 幂等与重试

每条命令必须带 `messageId` 和 `requestId`。

适配器需要保存已处理消息，例如：

```text
provider + serialNumber + messageId
```

重复消息直接返回之前的处理结果，不重复执行操作。

建议重试策略：

```text
第 1 次：立即重试
第 2 次：等待 2 秒
第 3 次：等待 10 秒
第 4 次：等待 30 秒
超过次数：进入 failed 和 DLQ
```

以下操作必须幂等：

- 设置开机状态
- 设置关机状态
- 注册任务启动
- 注册任务停止
- 设备状态更新

## 13. 安全设计

第三方系统不直接访问主系统 MongoDB，也不直接操作主系统 HTTP 管理接口。

建议：

- 每个平台使用独立 NATS Account。
- 每个适配器使用独立用户名和密码。
- 生产环境启用 TLS。
- 使用 Subject 权限限制访问范围。
- 适配器只能订阅自己的命令。
- 适配器只能发布自己的事件。

示例权限：

```text
允许订阅：cloudphone.v1.{provider}.cmd.rent-phone.>
允许发布：cloudphone.v1.{provider}.event.rent-phone.>
禁止访问：system.>
禁止访问：user.>
禁止访问：account.>
```

## 14. 平台配置

主系统配置增加独立连接配置：

```ini
cloudphone_nats_url = nats://user:password@cloudphone-nats.example.com:4222
```

未配置 `cloudphone_nats_url` 时，主系统不启动云手机 NATS 订阅，不影响其他功能。

建议增加 `cloudphone_providers` 配置：

```json
{
  "code": "rent-phone",
  "name": "第三方云手机平台",
  "enabled": true,
  "natsAccount": "cloudphone-rent-phone",
  "subjectPrefix": "cloudphone.v1",
  "adapterVersion": "1.0.0",
  "lastHeartbeatAt": "2026-12-05T12:00:00Z",
  "config": {}
}
```

平台配置应放在后台管理中，支持：

- 启用或禁用平台
- 查看适配器连接状态
- 查看适配器版本
- 查看最后心跳时间
- 测试设备同步
- 测试 NATS 连接

## 15. 推荐实施顺序

1. 统一使用 Subject 中的容器路由和 JSON 中的 `serialNumber`。
2. 扩展 `webStatus`、`agentStatus` 等设备状态字段。
3. 实现统一 NATS 消息 Envelope。
4. 实现设备发现事件和批量状态同步事件。
5. 实现设备自动同步和唯一性校验。
6. 实现开机、关机、刷新状态命令。
7. 实现注册任务下发和进度回传。
8. 启用 JetStream、重试和死信队列。
9. 增加平台配置管理。
10. 接入第二家云手机平台进行协议验证。

## 16. 结论

本方案将第三方云手机能力抽象为统一的设备和任务接口：

- 主系统负责业务和数据。
- NATS 负责命令、事件和任务消息。
- 适配器负责第三方平台协议转换。
- 设备序列号直接作为唯一设备 ID。
- JetStream 保证业务消息可靠投递。
- Subject 权限和独立账户保证平台隔离。

后续新增云手机平台时，只需新增对应适配器并遵循本协议，不需要修改主系统的设备管理和注册任务核心逻辑。
