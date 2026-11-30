import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';

export class AwsEnsureArchitectureStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // =================================================================
    // Day 2: VPC & Network (VPC, Public/Private/Isolated Subnets)
    // =================================================================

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