import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2'; // 追加

export class AwsEnsureArchitectureStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // =================================================================
    // Day 2: VPC & Network (VPC, Public/Private/Isolated Subnets)
    // =================================================================
    
    const vpc = new ec2.Vpc(this, 'TeppanVpc', {
      vpcName: 'teppan-vpc',
      ipAddresses: ec2.IpAddresses.cidr('10.0.0.0/16'), // VPCのIP範囲
      maxAzs: 2, // 高可用性のため2つのAZを利用（マルチAZ）
      natGateways: 1, // ※実務本番ではAZ数と同じ2にしますが、今回は学習用コスト削減のため1台
      subnetConfiguration: [
        {
          cidrMask: 24,
          name: 'Public',
          subnetType: ec2.SubnetType.PUBLIC,
        },
        {
          cidrMask: 24,
          name: 'Private',
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, // NAT Gateway経由で外に出られる
        },
        {
          cidrMask: 24,
          name: 'Isolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED, // 完全に閉ざされたサブネット
        },
      ],
    });

    // =================================================================
    // Day 3: IAM Roles & Policies
    // =================================================================

    // =================================================================
    // Day 4: Static Hosting (S3, CloudFront, OAC)
    // =================================================================

    // =================================================================
    // Day 5 - 8: Serverless API & Auth (API Gateway, Lambda, DynamoDB, Cognito)
    // =================================================================

    // =================================================================
    // Day 9 - 13: Event-Driven & Async (SQS, SNS, EventBridge, Step Functions)
    // =================================================================

    // =================================================================
    // Day 15 - 21: Container & Database (ECS Fargate, ALB, Aurora, ElastiCache)
    // =================================================================

    // =================================================================
    // Day 24 - 25: Security & Observability (WAF, CloudWatch)
    // =================================================================
  }
}