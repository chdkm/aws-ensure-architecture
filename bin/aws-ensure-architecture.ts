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
);