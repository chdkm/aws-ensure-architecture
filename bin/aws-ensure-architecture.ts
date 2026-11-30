#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { AwsEnsureArchitectureStack } from '../lib/aws-ensure-architecture-stack';

const app = new cdk.App();

new AwsEnsureArchitectureStack(app, 'AwsEnsureArchitectureStack', {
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
