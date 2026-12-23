#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { AwsEnsureArchitectureStack } from '../lib/aws-ensure-architecture-stack';

const app = new cdk.App();

const stack = new AwsEnsureArchitectureStack(app, 'AwsEnsureArchitectureStack', {
  env: {
    // デプロイ先のAWSアカウントとリージョン（東京）を明示
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION || 'ap-northeast-1',
  },
  description: 'AWS Ensure Architecture 25 Days Advent Calendar Stack',
});

// 全リソースに共通タグを付与（実務におけるコスト管理のベストプラクティス）
cdk.Tags.of(app).add('Project', 'AwsEnsureArchitecture');
cdk.Tags.of(app).add('ManagedBy', 'CDK');

// =================================================================
// [Day 23 追加]: cdk-nag によるセキュリティ静的解析の有効化
// =================================================================
cdk.Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));

// 検証用途やCDK標準のマネージドポリシー等で意図的に許容するルールを理由付きで抑制
cdk.Validations.of(stack).acknowledge(
  {
    id: 'AwsSolutions-IAM4',
    reason: 'CDK標準のLambda実行ロール等で使用されるAWSマネージドポリシーを許容するため',
  },
  {
    id: 'AwsSolutions-IAM5',
    reason: 'CDKのgrant系メソッドやログ出力で自動生成されるワイルドカード権限を許容するため',
  },
  // --- アクセスログ・フローログ系（検証環境のコスト・リソース肥大化防止）---
  { id: 'AwsSolutions-VPC7', reason: '学習・検証環境のためVPC Flow Logsの出力コストを省略（本番では有効化）' },
  { id: 'AwsSolutions-S1', reason: '学習・検証環境のためS3サーバーアクセスログ用バケットの作成を省略' },
  { id: 'AwsSolutions-CFR3', reason: '学習・検証環境のためCloudFrontアクセスログの出力を省略' },
  { id: 'AwsSolutions-APIG1', reason: '学習・検証環境のためAPI Gatewayのアクセスログ出力を省略' },
  { id: 'AwsSolutions-ELB2', reason: '学習・検証環境のためALBアクセスログ用S3バケットの作成を省略' },
  { id: 'AwsSolutions-SF1', reason: '学習・検証環境のためStep Functionsの全イベントログ出力を省略' },
  // --- エッジ・ネットワーク系（単一スタック検証構成の制約）---
  { id: 'AwsSolutions-CFR1', reason: '要件上、国別の地理的アクセス制限（Geo Restriction）は不要のため' },
  { id: 'AwsSolutions-CFR2', reason: '東京リージョン単一スタック完結のためALBへREGIONAL WAFを適用（本番ではus-east-1のCloudFront用WAFを使用）' },
  { id: 'AwsSolutions-CFR4', reason: '独自ドメイン・ACM証明書未設定のCloudFrontデフォルト証明書を使用しているため' },
  { id: 'AwsSolutions-CFR5', reason: '検証用ALBがHTTP（80番）リスナーのため（本番ではACMによるHTTPS化を実施）' },
  { id: 'AwsSolutions-EC23', reason: 'Public ALBは外部アクセスを受け付ける設計であり、カスタムヘッダーとWAFで保護しているため' },
  // --- 認証・API（検証用エンドポイント設定）---
  { id: 'AwsSolutions-COG1', reason: '学習・検証用のCognitoパスワードポリシーを使用しているため' },
  { id: 'AwsSolutions-COG2', reason: '学習・検証環境のためMFAの強制を省略（本番では必須化）' },
  { id: 'AwsSolutions-COG3', reason: 'Cognito Advanced Securityの追加課金を避けるため検証環境では無効化' },
  { id: 'AwsSolutions-APIG4', reason: '検証用の疎通確認エンドポイントで認証なしアクセスを許容しているため' },
  // --- データストア・シークレット（検証環境での削除容易性・コスト配慮）---
  { id: 'AwsSolutions-DDB3', reason: '検証環境のためDynamoDBのPITRを省略（本番では有効化）' },
  { id: 'AwsSolutions-SNS2', reason: '検証用アラート通知トピックのためKMSカスタマー管理キーの課金を省略' },
  { id: 'AwsSolutions-SMG4', reason: '学習・検証環境のためSecrets Managerの自動ローテーション用Lambda作成を省略' },
  { id: 'AwsSolutions-RDS6', reason: '本構成ではRDS Proxy + Secrets Managerによる認証を採用しているため' },
  { id: 'AwsSolutions-RDS10', reason: '検証終了後にcdk destroyで削除できるようAurora削除保護を無効化（本番では有効化）' },
  { id: 'AwsSolutions-RDS11', reason: 'Isolated Subnet内でSG制限（ECS -> RDS Proxy -> Aurora）済みのため標準ポート5432を許容' },
  {
    id: 'AwsSolutions-COG8',
    reason: 'Cognito Plusティアの追加課金を避けるため学習・検証環境では抑制（本番ではPlusティアを検討）',
  },
  {
    id: 'AwsSolutions-AEC5',
    reason: 'Isolated Subnet内でSecurity Group制限（ECS -> Redis）済みのため標準ポート6379を許容',
  },
  {
    id: 'AwsSolutions-AEC6',
    reason: '学習・検証環境のためRedis AUTHトークン管理を省略（本番ではSecrets Manager連携で有効化）',
  },
  {
    id: 'AwsSolutions-L1',
    reason: 'CloudFormation Validate推奨のnodejs24.xへ更新済み。cdk-nag@3.1.0側の最新ランタイム判定との差分のため一時的に抑制',
  },
);