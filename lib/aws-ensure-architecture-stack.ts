import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
// 今回追加するモジュール
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';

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

    // 1. ECSタスク実行ロール (Task Execution Role)
    // 役割: AWSの裏側のエージェントが、コンテナイメージをECRからPullしたり、ログをCloudWatchに書き出すための権限
    const ecsTaskExecutionRole = new iam.Role(this, 'EcsTaskExecutionRole', {
      roleName: 'ensure-ecs-task-execution-role',
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      managedPolicies: [
        // AWSが用意している標準のECS実行用ポリシーをアタッチ
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonECSTaskExecutionRolePolicy'),
      ],
    });

    // 2. ECSタスクロール (Task Role)
    // 役割: コンテナ内で動くアプリケーション自体が、他のAWSサービス（S3やDynamoDBなど）を操作するための権限
    const ecsTaskRole = new iam.Role(this, 'EcsTaskRole', {
      roleName: 'ensure-ecs-task-role',
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
    });

    // 【最小権限の実践】
    // タスクロールは初期状態では「権限ゼロ」にしておきます。
    // 今後、S3やRDS Proxyなどのリソースを作成した際に、
    // s3Bucket.grantReadWrite(ecsTaskRole) のように必要な権限だけを都度ピンポイントで追加していきます。

    // =================================================================
    // Day 4: Static Hosting (S3, CloudFront, OAC)
    // =================================================================

    // 1. フロントエンド配置用のS3バケットを作成
    const frontendBucket = new s3.Bucket(this, 'FrontendBucket', {
      // バケット名は全世界で一意である必要があるため、アカウントIDなどを末尾に付与する
      bucketName: `ensure-frontend-${this.account}-${this.region}`,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, // パブリックアクセスを完全ブロック
      
      // 【実務注意】本番環境ではRETAIN（保持）にしますが、本連載の検証環境では
      // スタック削除時にバケットごと綺麗に消せるように設定しておきます
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true, 
    });

    // 2. CloudFront ディストリビューションの作成（OACを利用）
    const distribution = new cloudfront.Distribution(this, 'FrontendDistribution', {
      defaultBehavior: {
        // withOriginAccessControl() を使うことで、面倒なOACの作成とS3バケットポリシーへの権限付与をCDKが自動でやってくれる
        origin: origins.S3BucketOrigin.withOriginAccessControl(frontendBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      defaultRootObject: 'index.html',
    });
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