# ゼロから作る本番レベルのAWS鉄板アーキテクチャ 25日間 (AWS CDK)

Qiitaアドベントカレンダー「ゼロから作るAWS構成 25日間」の公開コードリポジトリです。
AWS CDK (TypeScript) を使用し、1日目から25日目にかけて段階的に本番レベルのインフラ構成を構築していきます。

## ブランチ構成・使い方

各日の記事に対応する完成コードを、日付ごとのブランチ（`day01` 〜 `day25`）で管理しています。
特定の日のコードを手元で確認したい場合は、該当ブランチをチェックアウトしてください。

```bash
git clone [https://github.com/](https://github.com/)<ご自身のユーザー名>/aws-ensure-architecture.git
cd aws-ensure-architecture

# 例: 2日目（VPC構築）のコードを確認する場合
git fetch origin
git checkout day02
```
