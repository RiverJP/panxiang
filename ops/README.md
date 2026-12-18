# 运维脚本

服务器上的安装位置与用途：

| 仓库文件 | 安装到 | 作用 |
|---|---|---|
| `panxiang-backup.sh` | `/usr/local/bin/panxiang-backup.sh` | 备份订单库（SQLite 一致性快照）、`data/`、`.env`、`keys/` 到 `/var/backups/panxiang/`，保留 30 天 |
| `panxiang-backup.service` / `.timer` | `/etc/systemd/system/` | 每天 03:30 运行备份 |
| `panxiang-health.mjs` | `/usr/local/bin/panxiang-health.mjs` | 健康检查：服务、HTTPS、证书剩余天数、商品同步、缺货商品、卡住的订单、汇率、备份、磁盘 |
| `panxiang-health.service` / `.timer` | `/etc/systemd/system/` | 每 15 分钟运行健康检查 |

告警推送：在 `/etc/panxiang-health.env`（权限 600）中填写企业微信群机器人地址：

```dotenv
ALERT_WECOM_WEBHOOK=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...
```

同一问题最多每 6 小时提醒一次（`ALERT_REPEAT_HOURS`），问题消失后会发一条“已恢复”。

常用命令：

```bash
systemctl start panxiang-health.service && journalctl -u panxiang-health -n 20 -o cat   # 立即检查
systemctl start panxiang-backup.service && ls -lh /var/backups/panxiang/                # 立即备份
tar -xzf /var/backups/panxiang/panxiang-<时间>.tar.gz -C /tmp                           # 解开备份查看
```

恢复：停服务 → 用备份中的 `panxiang/data/`、`.env`、`keys/` 覆盖 `/opt/panxiang-recharge/` 对应内容 → 启动服务。
