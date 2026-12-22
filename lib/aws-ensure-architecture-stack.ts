import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as path from 'path';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as snsSubscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as sfnTasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as elasticache from 'aws-cdk-lib/aws-elasticache';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
// 既存のimportに以下を追加
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';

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
      enforceSSL: true,
      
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

    // [Day 8 追加]: 1. Cognito ユーザープールの作成
    const userPool = new cognito.UserPool(this, 'EnsureUserPool', {
      userPoolName: 'ensure-user-pool',
      selfSignUpEnabled: true, // ユーザー自身のサインアップを許可
      signInAliases: { email: true }, // メールアドレスでログイン
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY, // 検証用
    });

    // [Day 8 追加]: 2. アプリケーションクライアントの作成
    const userPoolClient = userPool.addClient('EnsureAppClient', {
      userPoolClientName: 'ensure-spa-client',
      authFlows: {
        userSrp: true, // パスワードをネットワークに流さない安全な認証フロー
      },
    });

    // (Day 7 実装): DynamoDBテーブルの作成
    const appTable = new dynamodb.Table(this, 'EnsureAppTable', {
      tableName: `ensure-app-table-${this.region}`,
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // (Day 7 実装): Lambda関数の作成
    const apiHandler = new lambdaNodejs.NodejsFunction(this, 'ApiHandler', {
      functionName: 'ensure-api-handler',
      entry: path.join(__dirname, '../src/handlers/hello.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 256,
      environment: { TABLE_NAME: appTable.tableName },
      tracing: lambda.Tracing.ACTIVE, // ★[Day 21 追加]: AWS X-Ray による分散トレーシングを有効化
      bundling: { minify: true, sourceMap: true },
    });
    appTable.grantReadWriteData(apiHandler);

    // (Day 7 実装): API Gateway (HTTP API) の作成
    const httpApi = new apigwv2.HttpApi(this, 'EnsureHttpApi', {
      apiName: 'ensure-http-api',
      corsPreflight: {
        allowOrigins: ['*'],
        allowMethods: [apigwv2.CorsHttpMethod.ANY],
        allowHeaders: ['Authorization', 'Content-Type'], // JWTを送るためAuthorizationヘッダーを許可
      },
    });

    // [Day 8 追加]: 3. JWTオーソライザーの作成
    const jwtAuthorizer = new HttpJwtAuthorizer('EnsureJwtAuthorizer', userPool.userPoolProviderUrl, {
      jwtAudience: [userPoolClient.userPoolClientId],
    });

    // (Day 7 実装): ルーティングの設定 (Day 8: authorizerを追加)
    const lambdaIntegration = new HttpLambdaIntegration('LambdaIntegration', apiHandler);

    httpApi.addRoutes({
      path: '/{proxy+}',
      methods: [apigwv2.HttpMethod.ANY],
      integration: lambdaIntegration,
      authorizer: jwtAuthorizer, // ★ここに1行追加するだけでAPIが保護される
    });

    // デプロイ後、動作確認用に各種URL・IDを出力する
    new cdk.CfnOutput(this, 'HttpApiUrl', { value: httpApi.url ?? '' });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });

    // =================================================================
    // Day 9 - 13: Event-Driven & Async (SQS, SNS, EventBridge, Step Functions)
    // =================================================================

    // [Day 9 追加]: 1. デッドレターキュー (DLQ) の作成
    const deadLetterQueue = new sqs.Queue(this, 'EnsureDeadLetterQueue', {
      queueName: 'ensure-async-dlq',
      retentionPeriod: cdk.Duration.days(14), // 調査用に最大14日間保持
      enforceSSL: true,
    });

    // [Day 9 追加]: 2. メインのSQSキューの作成
    const mainQueue = new sqs.Queue(this, 'EnsureMainQueue', {
      queueName: 'ensure-async-queue',
      visibilityTimeout: cdk.Duration.seconds(180), // Lambdaタイムアウト(30秒) × 6倍
      enforceSSL: true,
      deadLetterQueue: {
        queue: deadLetterQueue,
        maxReceiveCount: 3, // 3回処理に失敗したらDLQへ移動
      },
    });

    // [Day 9 追加]: 3. 既存のAPI用Lambda (apiHandler) に、キューへの送信権限を付与
    // （※最小権限の原則：送信権限のみをピンポイントで付与）
    mainQueue.grantSendMessages(apiHandler);
    apiHandler.addEnvironment('QUEUE_URL', mainQueue.queueUrl);

    // [Day 9 追加]: 4. 非同期処理を実行するワーカーLambdaの作成
    const workerHandler = new lambdaNodejs.NodejsFunction(this, 'WorkerHandler', {
      functionName: 'ensure-worker-handler',
      entry: path.join(__dirname, '../src/handlers/worker.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.seconds(30), // SQSの可視性タイムアウトと整合させる
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
    });

    // [Day 9 追加]: 5. SQSをトリガーとしてワーカーLambdaを起動する設定（イベントソースマッピング）
    workerHandler.addEventSource(
      new SqsEventSource(mainQueue, {
        batchSize: 10, // 一度に最大10件のメッセージをまとめて処理
        reportBatchItemFailures: true, // 部分的なバッチ失敗（Partial Batch Response）を有効化
      })
    );

    

    // =================================================================
    // [Day 10 追加]: SNS + SQS ファンアウト構成
    // =================================================================

    // 1. イベント配信のハブとなるSNSトピックを作成
    const eventTopic = new sns.Topic(this, 'EnsureEventTopic', {
      topicName: 'ensure-event-topic',
      enforceSSL: true,
    });

    // 2. API用Lambda (apiHandler) にSNSトピックへの発行権限（Publish）を付与
    eventTopic.grantPublish(apiHandler);
    apiHandler.addEnvironment('EVENT_TOPIC_ARN', eventTopic.topicArn);

    // 3. 2つ目のサブスクライバー用リソース（分析・集計用キュー＆DLQ）
    const analyticsDlq = new sqs.Queue(this, 'EnsureAnalyticsDlq', {
      queueName: 'ensure-analytics-dlq',
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
    });

    const analyticsQueue = new sqs.Queue(this, 'EnsureAnalyticsQueue', {
      queueName: 'ensure-analytics-queue',
      visibilityTimeout: cdk.Duration.seconds(180),
      deadLetterQueue: {
        queue: analyticsDlq,
        maxReceiveCount: 3,
      },
      enforceSSL: true,
    });

    // 4. 分析ワーカー用Lambdaの作成とイベントソースマッピング
    const analyticsWorkerHandler = new lambdaNodejs.NodejsFunction(this, 'AnalyticsWorkerHandler', {
      functionName: 'ensure-analytics-worker-handler',
      entry: path.join(__dirname, '../src/handlers/analytics-worker.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.seconds(30),
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
    });

    analyticsWorkerHandler.addEventSource(
      new SqsEventSource(analyticsQueue, {
        batchSize: 10,
        reportBatchItemFailures: true,
      })
    );

    // 5. SNSトピックに2つのSQSキューをサブスクライブ（ファンアウト）
    // rawMessageDelivery: true にすることで、SNS特有のラッパーJSONを省き、
    // 元のメッセージをそのままSQSへ届けることができる（実務の定番設定）
    eventTopic.addSubscription(
      new snsSubscriptions.SqsSubscription(mainQueue, {
        rawMessageDelivery: true,
      })
    );

    eventTopic.addSubscription(
      new snsSubscriptions.SqsSubscription(analyticsQueue, {
        rawMessageDelivery: true,
      })
    );

    // =================================================================
    // [Day 11 追加]: EventBridge (イベントルーティング & 定期バッチ実行)
    // =================================================================

    // 1. アプリケーション専用のカスタムイベントバスを作成
    // （※デフォルトバスと分けることで、AWS標準イベントと自前アプリのイベントが混ざるのを防ぐ）
    const eventBus = new events.EventBus(this, 'EnsureEventBus', {
      eventBusName: 'ensure-event-bus',
    });

    // API用Lambda (apiHandler) にイベント発行権限（PutEvents）を付与
    eventBus.grantPutEventsTo(apiHandler);
    apiHandler.addEnvironment('EVENT_BUS_NAME', eventBus.eventBusName);

    // 2. イベントルーティングルールの作成
    // 例: sourceが 'ensure.app.order' かつ detailTypeが 'OrderCreated' のイベントだけを mainQueue へ流す
    new events.Rule(this, 'OrderCreatedRule', {
      ruleName: 'ensure-order-created-rule',
      eventBus,
      eventPattern: {
        source: ['ensure.app.order'],
        detailType: ['OrderCreated'],
      },
      targets: [new targets.SqsQueue(mainQueue)],
    });

    // 3. 定期バッチ用Lambdaの作成
    const batchWorkerHandler = new lambdaNodejs.NodejsFunction(this, 'BatchWorkerHandler', {
      functionName: 'ensure-batch-worker-handler',
      entry: path.join(__dirname, '../src/handlers/batch-worker.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.seconds(60),
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
    });

    // 4. スケジュール実行ルール（Cron）の作成
    // 注意: EventBridge RuleのCronはUTC基準。日本時間(JST)の深夜3:00は UTC 18:00 となる
    new events.Rule(this, 'DailyBatchRule', {
      ruleName: 'ensure-daily-batch-rule',
      schedule: events.Schedule.cron({ minute: '0', hour: '18' }),
      targets: [new targets.LambdaFunction(batchWorkerHandler)],
    });
    
    // =================================================================
    // [Day 13 追加]: AWS Step Functions (業務ワークフローのオーケストレーション)
    // =================================================================

    // 1. 決済処理用Lambdaの作成
    const paymentHandler = new lambdaNodejs.NodejsFunction(this, 'PaymentHandler', {
      functionName: 'ensure-payment-handler',
      entry: path.join(__dirname, '../src/handlers/payment.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.seconds(15),
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
    });

    // 2. 失敗時の終了ステートと補償・通知タスクの定義
    const orderFailed = new sfn.Fail(this, 'OrderFailed', {
      error: 'OrderProcessingFailed',
      cause: 'Payment failed after retries',
    });

    // 決済失敗時にSQSへ失敗イベントを積むタスク（補償処理・アラート通知の起点）
    const notifyFailureTask = new sfnTasks.SqsSendMessage(this, 'HandlePaymentFailure', {
      queue: mainQueue,
      messageBody: sfn.TaskInput.fromJsonPathAt('$'),
    }).next(orderFailed);

    // 3. 決済Lambdaを呼び出すタスクの定義（リトライ ＆ エラー分岐付き）
    const processPaymentTask = new sfnTasks.LambdaInvoke(this, 'ProcessPayment', {
      lambdaFunction: paymentHandler,
      // 元の入力データ（orderId等）を消さずに、Lambdaの返り値だけを $.paymentResult に格納する
      resultPath: '$.paymentResult',
      payloadResponseOnly: true,
    });

    // 一時的なエラーに対する指数バックオフリトライ設定
    processPaymentTask.addRetry({
      errors: ['States.TaskFailed'],
      interval: cdk.Duration.seconds(2),
      maxAttempts: 3,
      backoffRate: 2.0, // 2秒 -> 4秒 -> 8秒 と間隔を広げてリトライ
    });

    // リトライ上限を超えた場合はエラー分岐（Catch）へ遷移させる
    processPaymentTask.addCatch(notifyFailureTask, {
      resultPath: '$.errorInfo',
    });

    // 4. 【Lambdaレス統合】DynamoDBへ直接注文データを書き込むタスク
    const saveOrderTask = new sfnTasks.DynamoPutItem(this, 'SaveOrderToDynamoDB', {
      table: appTable,
      item: {
        PK: sfnTasks.DynamoAttributeValue.fromString(
          sfn.JsonPath.format('USER#{}', sfn.JsonPath.stringAt('$.userId'))
        ),
        SK: sfnTasks.DynamoAttributeValue.fromString(
          sfn.JsonPath.format('ORDER#{}', sfn.JsonPath.stringAt('$.orderId'))
        ),
        transactionId: sfnTasks.DynamoAttributeValue.fromString(
          sfn.JsonPath.stringAt('$.paymentResult.transactionId')
        ),
        status: sfnTasks.DynamoAttributeValue.fromString('CONFIRMED'),
      },
      resultPath: '$.dynamoResult',
    });

    const orderSucceeded = new sfn.Succeed(this, 'OrderSucceeded');

    // 5. ステート（処理の流れ）を繋いでステートマシンを構築
    const workflowDefinition = processPaymentTask
      .next(saveOrderTask)
      .next(orderSucceeded);

    const orderStateMachine = new sfn.StateMachine(this, 'EnsureOrderStateMachine', {
      stateMachineName: 'ensure-order-state-machine',
      definitionBody: sfn.DefinitionBody.fromChainable(workflowDefinition),
      stateMachineType: sfn.StateMachineType.STANDARD, // 厳密に1回実行＆履歴可視化
      timeout: cdk.Duration.minutes(5),
      tracingEnabled: true,
    });

    // 6. API用Lambda (apiHandler) にステートマシン起動権限を付与（最小権限）
    orderStateMachine.grantStartExecution(apiHandler);
    apiHandler.addEnvironment('STATE_MACHINE_ARN', orderStateMachine.stateMachineArn);
  
    // =================================================================
    // Day 14 - 20: Container & DB Layer (ECS Fargate, ALB, Aurora, RDS Proxy, ElastiCache)
    // =================================================================

    // 1. ECSクラスターの作成
    const cluster = new ecs.Cluster(this, 'EnsureEcsCluster', {
      clusterName: 'ensure-ecs-cluster',
      vpc, // Day 2で作成した3層VPCを指定
      containerInsights: true, // CPU/メモリ等のメトリクス可視化を有効化
    });

    // 2. コンテナログ用のCloudWatch Logsグループを作成
    const ecsLogGroup = new logs.LogGroup(this, 'EnsureEcsLogGroup', {
      logGroupName: '/ecs/ensure-app',
      retention: logs.RetentionDays.ONE_WEEK, // ログの無期限肥大化（コスト増）を防ぐ
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 3. Fargateタスク定義の作成（Day 3の2つのIAMロールをここで紐付け）
    const taskDefinition = new ecs.FargateTaskDefinition(this, 'EnsureTaskDef', {
      family: 'ensure-app-task',
      cpu: 256, // 0.25 vCPU
      memoryLimitMiB: 512, // 0.5 GB
      executionRole: ecsTaskExecutionRole, // コンテナ起動・ログ出力用の裏方ロール
      taskRole: ecsTaskRole, // アプリケーション本体がAWSリソースを触るロール
    });

    // =================================================================
    // [Day 15 追加]: 1. アプリケーション用シークレットの作成
    // =================================================================
    // 人間がパスワードを手書きせず、AWS側で安全なランダム文字列をJSON形式で自動生成する
    const appSecret = new secretsmanager.Secret(this, 'EnsureAppSecret', {
      secretName: 'ensure/app/config',
      description: 'Application secret keys for Ensure ECS service',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          appName: 'ensure-app',
        }),
        generateStringKey: 'apiKey', // {"appName": "ensure-app", "apiKey": "<自動生成された安全な文字列>"} が作られる
        excludePunctuation: true, // 環境変数やURLで扱いにくい記号を除外
        passwordLength: 32,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY, // 検証用: スタック削除時に即時削除可能にする
    });

    // =================================================================
    // [Day 14 の定義を更新]: 2. 既存のコンテナ定義に secrets を追記
    // =================================================================
    taskDefinition.addContainer('AppContainer', {
      image: ecs.ContainerImage.fromRegistry('public.ecr.aws/nginx/nginx:alpine'),
      portMappings: [{ containerPort: 80 }],
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: 'ensure-app',
        logGroup: ecsLogGroup,
      }),
      // ★[Day 15 追記]: Secrets Managerの特定キー（apiKey）だけを環境変数 APP_API_KEY として注入
      secrets: {
        APP_API_KEY: ecs.Secret.fromSecretsManager(appSecret, 'apiKey'),
      },
    });

    // 4. ECSサービスの作成（Private SubnetにマルチAZ配置）
    const ecsService = new ecs.FargateService(this, 'EnsureEcsService', {
      serviceName: 'ensure-app-service',
      cluster,
      taskDefinition,
      desiredCount: 2, // 高可用性のため2つのAZに分散配置
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }, // Private Subnetを指定
      assignPublicIp: false, // 外部から直接アクセスさせない
      circuitBreaker: { rollback: true }, // デプロイ失敗時に自動で前の正常版へロールバック
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
    });

    // 5. ALB（Application Load Balancer）の作成（Public Subnetに配置）
    const alb = new elbv2.ApplicationLoadBalancer(this, 'EnsureAlb', {
      loadBalancerName: 'ensure-app-alb',
      vpc,
      internetFacing: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC }, // Public Subnetを指定
    });

    // [Day 20 追加]: CloudFrontからのアクセスであることを証明するカスタムヘッダー値
    // （※実務ではSecrets Managerや環境変数から注入します）
    const originVerifyHeaderValue = 'ensure-cloudfront-secret-token-2026';

    // [Day 20 更新]: ECS用のターゲットグループを明示的に定義
    const ecsTargetGroup = new elbv2.ApplicationTargetGroup(this, 'EnsureEcsTargetGroup', {
      targetGroupName: 'ensure-ecs-tg',
      vpc,
      port: 80,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [ecsService],
      healthCheck: {
        path: '/',
        interval: cdk.Duration.seconds(30),
        healthyHttpCodes: '200',
      },
    });

    // 6. リスナーとターゲットグループの設定（ALB -> ECSのルーティング）
    const listener = alb.addListener('HttpListener', {
      port: 80,
      open: true, // インターネットからの80番ポートアクセスを許可
      // ★[Day 20 追加]: デフォルトアクションはすべて 403 Forbidden で遮断（ALB直叩き防止）
      defaultAction: elbv2.ListenerAction.fixedResponse(403, {
        contentType: 'text/plain',
        messageBody: 'Access Denied: Direct access to ALB is forbidden.',
      }),
    });

    // ★[Day 20 追加]: CloudFrontが付与するカスタムヘッダーが一致した場合のみECSへ転送
    listener.addAction('AllowCloudFrontAction', {
      priority: 10,
      conditions: [
        elbv2.ListenerCondition.httpHeader('X-Origin-Verify', [originVerifyHeaderValue]),
      ],
      action: elbv2.ListenerAction.forward([ecsTargetGroup]),
    });

    // デプロイ後、動作確認用にALBのDNS名を出力する
    new cdk.CfnOutput(this, 'AlbDnsName', {
      value: alb.loadBalancerDnsName,
      description: 'The DNS name of the Application Load Balancer',
    });

    // =================================================================
    // [Day 16 追加]: Amazon Aurora (PostgreSQL / Serverless v2) の構築
    // =================================================================

    //  Aurora PostgreSQL クラスターの作成（Isolated Subnet に配置）
    const dbCluster = new rds.DatabaseCluster(this, 'EnsureAuroraCluster', {
      clusterIdentifier: 'ensure-aurora-cluster',
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        // ※CDKのバージョンによって利用可能な最新パッチバージョンは異なります
        version: rds.AuroraPostgresEngineVersion.VER_16_4,
      }),
      // ★[Day 15の伏線回収]: パスワードを自動生成し、Secrets Managerへ安全に格納する
      credentials: rds.Credentials.fromGeneratedSecret('postgres', {
        secretName: 'ensure/db/credentials',
      }),
      defaultDatabaseName: 'ensure_app_db',
      vpc,
      // ★[Day 2の伏線回収]: インターネットから完全に隔離された Isolated Subnet に配置
      vpcSubnets: {
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
      },
      // Serverless v2 による自動スケーリング設定（最小0.5 ACU 〜 最大2.0 ACU）
      serverlessV2MinCapacity: 0.5,
      serverlessV2MaxCapacity: 2,
      writer: rds.ClusterInstance.serverlessV2('WriterInstance'),
      readers: [
        // 高可用性（マルチAZ）のためリーダーインスタンスを1台配置
        rds.ClusterInstance.serverlessV2('ReaderInstance', {
          scaleWithWriter: true,
        }),
      ],
      storageEncrypted: true, // 保存データの暗号化を強制（本番必須）
      // 【実務注意】本番環境では RETAIN / SNAPSHOT にしますが、検証環境では削除可能にしておきます
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 接続先エンドポイントとシークレットARNを出力
    new cdk.CfnOutput(this, 'AuroraClusterEndpoint', {
      value: dbCluster.clusterEndpoint.hostname,
      description: 'The writer endpoint of the Aurora PostgreSQL cluster',
    });

    // =================================================================
    // [Day 17 追加]: Amazon RDS Proxy の構築と接続経路の統合
    // =================================================================

    // 1. Auroraクラスターに紐づく RDS Proxy を作成
    const rdsProxy = dbCluster.addProxy('EnsureRdsProxy', {
      dbProxyName: 'ensure-aurora-proxy',
      // Day 16で自動生成したSecrets Managerの認証情報を参照
      secrets: [dbCluster.secret!],
      vpc,
      // Auroraと同じく Isolated Subnet に配置
      vpcSubnets: {
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
      },
      requireTLS: true, // TLS（暗号化通信）を強制（本番必須）
      debugLogging: false, // 本番環境ではログ肥大化と機密情報出力を防ぐためfalse
      maxConnectionsPercent: 90, // DBの最大接続数のうち90%までをProxyが管理
      borrowTimeout: cdk.Duration.seconds(120), // コネクション取得待ちのタイムアウト
    });

    // 2. 【最小権限のネットワーク設計】
    // Day 16の「ECS -> Aurora直接許可」は削除し、「ECS -> RDS Proxy」のみを許可する
    // （※RDS Proxy -> Aurora 間の5432番ポート許可は addProxy() が自動生成してくれます）
    rdsProxy.connections.allowFrom(
      ecsService,
      ec2.Port.tcp(5432),
      'Allow ECS Fargate service to connect to Aurora via RDS Proxy'
    );

    // 3. 接続先エンドポイントの出力（アプリ側にはAuroraではなくProxyのエンドポイントを渡す）
    new cdk.CfnOutput(this, 'RdsProxyEndpoint', {
      value: rdsProxy.endpoint,
      description: 'The endpoint of the Amazon RDS Proxy',
    });

    // =================================================================
    // [Day 18 追加]: Amazon ElastiCache (Redis) の構築
    // =================================================================

    // 1. ElastiCache用のセキュリティグループを作成
    const redisSecurityGroup = new ec2.SecurityGroup(this, 'EnsureRedisSg', {
      vpc,
      securityGroupName: 'ensure-redis-sg',
      description: 'Security group for ElastiCache Redis cluster',
      allowAllOutbound: false, // 外部への不要な通信を遮断
    });

    // 2. 【最小権限のネットワーク設計】ECS Fargateからのみ 6379番ポート（Redis）を許可
    ecsService.connections.allowTo(
      redisSecurityGroup,
      ec2.Port.tcp(6379),
      'Allow ECS Fargate service to connect to ElastiCache Redis'
    );

    // 3. Isolated Subnet を指定したサブネットグループを作成
    const redisSubnetGroup = new elasticache.CfnSubnetGroup(this, 'EnsureRedisSubnetGroup', {
      cacheSubnetGroupName: 'ensure-redis-subnet-group',
      description: 'Subnet group for ElastiCache Redis in Isolated Subnets',
      subnetIds: vpc.selectSubnets({
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
      }).subnetIds,
    });

    // 4. ElastiCache (Redis) レプリケーショングループの作成（マルチAZ・暗号化有効）
    const redisCluster = new elasticache.CfnReplicationGroup(this, 'EnsureRedisCluster', {
      replicationGroupId: 'ensure-redis-cluster',
      replicationGroupDescription: 'Production-grade ElastiCache Redis for Ensure Architecture',
      engine: 'redis',
      cacheNodeType: 'cache.t4g.micro', // Gravitonベースのコスパに優れたノード
      numCacheClusters: 2, // プライマリ1 + レプリカ1 の高可用性構成
      automaticFailoverEnabled: true, // 障害時の自動フェイルオーバーを有効化
      multiAzEnabled: true, // 複数AZへ自動分散配置
      atRestEncryptionEnabled: true, // 保存データの暗号化（本番必須）
      transitEncryptionEnabled: true, // 通信経路のTLS暗号化（本番必須）
      cacheSubnetGroupName: redisSubnetGroup.ref,
      securityGroupIds: [redisSecurityGroup.securityGroupId],
    });
    // サブネットグループの作成完了を待ってからクラスターを作成する依存関係を明示
    redisCluster.addDependency(redisSubnetGroup);

    // 5. 接続先エンドポイント（プライマリ）の出力
    new cdk.CfnOutput(this, 'RedisPrimaryEndpoint', {
      value: redisCluster.attrPrimaryEndPointAddress,
      description: 'The primary endpoint address of ElastiCache Redis',
    });

    // =================================================================
    // [Day 20 追加]: CloudFront マルチオリジン統合 & AWS WAF
    // =================================================================

    // 1. CloudFront に `/api/*` -> API Gateway (Day 7) のルーティングを追加
    // ※Day 4で作成した CloudFront Distribution の変数名（例: distribution）に合わせてください
    distribution.addBehavior(
      '/api/*',
      new origins.HttpOrigin(cdk.Fn.parseDomainName(httpApi.apiEndpoint)),
      {
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED, // 動的APIのためキャッシュ無効
        // ★重要: Hostヘッダーを転送するとAPI Gatewayが403を返すため、Host以外を転送する
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      }
    );

    // 2. CloudFront に `/app/*` -> ALB (Day 14) のルーティングを追加
    distribution.addBehavior(
      '/app/*',
      new origins.LoadBalancerV2Origin(alb, {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
        // ★ALBのリスナールールと一致するカスタムヘッダーを自動付与
        customHeaders: {
          'X-Origin-Verify': originVerifyHeaderValue,
        },
      }),
      {
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
      }
    );

    // 3. AWS WAF (Web ACL) の作成（マネージドルール + レート制限）
    // ※単一スタックで完結させるため REGIONAL スコープでALBへ適用
    const webAcl = new wafv2.CfnWebACL(this, 'EnsureWebAcl', {
      name: 'ensure-app-web-acl',
      scope: 'REGIONAL',
      defaultAction: { allow: {} },
      visibilityConfig: {
        cloudWatchMetricsEnabled: true,
        metricName: 'EnsureWebAclMetric',
        sampledRequestsEnabled: true,
      },
      rules: [
        // ルール1: OWASP Top 10などの一般的なWeb攻撃を防御
        {
          name: 'AWSManagedRulesCommonRuleSet',
          priority: 1,
          overrideAction: { none: {} },
          statement: {
            managedRuleGroupStatement: {
              vendorName: 'AWS',
              name: 'AWSManagedRulesCommonRuleSet',
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: 'CommonRuleSetMetric',
            sampledRequestsEnabled: true,
          },
        },
        // ルール2: 既知の不正な入力パターン（Log4j等）を防御
        {
          name: 'AWSManagedRulesKnownBadInputsRuleSet',
          priority: 2,
          overrideAction: { none: {} },
          statement: {
            managedRuleGroupStatement: {
              vendorName: 'AWS',
              name: 'AWSManagedRulesKnownBadInputsRuleSet',
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: 'KnownBadInputsMetric',
            sampledRequestsEnabled: true,
          },
        },
        // ルール3: レート制限（同一IPから5分間に1,000リクエスト超過でブロック）
        {
          name: 'RateLimitRule',
          priority: 3,
          action: { block: {} },
          statement: {
            rateBasedStatement: {
              limit: 1000,
              aggregateKeyType: 'IP',
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: 'RateLimitMetric',
            sampledRequestsEnabled: true,
          },
        },
      ],
    });

    // 4. 作成した Web ACL を ALB に紐付け
    new wafv2.CfnWebACLAssociation(this, 'EnsureAlbWafAssociation', {
      resourceArn: alb.loadBalancerArn,
      webAclArn: webAcl.attrArn,
    });

    // =================================================================
    // [Day 21 追加]: 運用・監視層 (CloudWatch アラーム & ダッシュボード)
    // =================================================================

    // 1. アラート通知用のSNSトピックを作成（Slack連携やメール通知の起点）
    const alertTopic = new sns.Topic(this, 'EnsureAlertTopic', {
      topicName: 'ensure-alert-topic',
      displayName: 'Ensure Architecture Alert Topic',
      enforceSSL: true,
    });

    // 2. 最重要アラーム①: API Lambda のエラー検知
    const lambdaErrorAlarm = new cloudwatch.Alarm(this, 'ApiLambdaErrorAlarm', {
      alarmName: 'ensure-api-lambda-errors',
      alarmDescription: 'API Lambda でエラーが発生しました',
      metric: apiHandler.metricErrors({
        period: cdk.Duration.minutes(5),
        statistic: 'Sum',
      }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    lambdaErrorAlarm.addAlarmAction(new cwActions.SnsAction(alertTopic));

    // 3. 最重要アラーム②: ALB の 5xx エラー検知
    const alb5xxAlarm = new cloudwatch.Alarm(this, 'Alb5xxErrorAlarm', {
      alarmName: 'ensure-alb-5xx-errors',
      alarmDescription: 'ALB で 5xx エラーが急増しています',
      metric: alb.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT, {
        period: cdk.Duration.minutes(5),
        statistic: 'Sum',
      }),
      threshold: 5,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    alb5xxAlarm.addAlarmAction(new cwActions.SnsAction(alertTopic));

    // 4. 最重要アラーム③: SQS デッドレターキュー (DLQ) のメッセージ滞留検知
    const dlqAlarm = new cloudwatch.Alarm(this, 'DeadLetterQueueAlarm', {
      alarmName: 'ensure-dlq-messages-visible',
      alarmDescription: 'DLQ に処理失敗メッセージが滞留しています。調査が必要です',
      metric: deadLetterQueue.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(5),
        statistic: 'Maximum',
      }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    dlqAlarm.addAlarmAction(new cwActions.SnsAction(alertTopic));

    // 5. システム全体の健康状態を一望する CloudWatch ダッシュボードを作成
    const dashboard = new cloudwatch.Dashboard(this, 'EnsureDashboard', {
      dashboardName: 'ensure-architecture-dashboard',
    });

    dashboard.addWidgets(
      // 1段目: サーバーレス層（Lambda 実行回数 & エラー / レイテンシ）
      new cloudwatch.GraphWidget({
        title: 'API Lambda - Invocations & Errors',
        left: [apiHandler.metricInvocations()],
        right: [apiHandler.metricErrors()],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: 'API Lambda - Duration (p95)',
        left: [apiHandler.metricDuration({ statistic: 'p95' })],
        width: 12,
      }),
      // 2段目: コンテナ層（ECS CPU/メモリ & ALB リクエスト数）
      new cloudwatch.GraphWidget({
        title: 'ECS Fargate - CPU & Memory Utilization (%)',
        left: [ecsService.metricCpuUtilization(), ecsService.metricMemoryUtilization()],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: 'ALB - Request Count & 5xx Errors',
        left: [alb.metrics.requestCount()],
        right: [alb.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT)],
        width: 12,
      }),
      // 3段目: 非同期層（SQS メインキュー & DLQ 滞留数）
      new cloudwatch.GraphWidget({
        title: 'SQS - Queue Depth (Main vs DLQ)',
        left: [
          mainQueue.metricApproximateNumberOfMessagesVisible(),
          deadLetterQueue.metricApproximateNumberOfMessagesVisible(),
        ],
        width: 24,
      })
    );

    // =================================================================
    // [Day 22 追加]: GitHub Actions + OIDC によるパスワードレスCI/CD基盤
    // =================================================================

    const githubOwner = '<ご自身のGitHubユーザー名>';
    const githubRepo = 'aws-ensure-architecture';

    // 1. GitHub用の OIDC プロバイダを作成
    // （※1つのAWSアカウントに1つだけ作成可能。すでに存在する場合は fromOpenIdConnectProviderArn で参照する）
    const githubOidcProvider = new iam.OpenIdConnectProvider(this, 'GitHubOidcProvider', {
      url: '[https://token.actions.githubusercontent.com](https://token.actions.githubusercontent.com)',
      clientIds: ['sts.amazonaws.com'],
    });

    // 2. GitHub Actions が引き受ける（AssumeRole）デプロイ用 IAM ロールを作成
    const githubActionsDeployRole = new iam.Role(this, 'GitHubActionsDeployRole', {
      roleName: 'ensure-github-actions-deploy-role',
      description: 'IAM Role for GitHub Actions to run CDK diff and deploy via OIDC',
      // ★ここがセキュリティの肝: 対象リポジトリからのリクエストのみを許可
      assumedBy: new iam.WebIdentityPrincipal(
        githubOidcProvider.openIdConnectProviderArn,
        {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          },
          StringLike: {
            // PR時のdiffとmainマージ時のdeployを許可するため、対象リポジトリ配下に限定
            'token.actions.githubusercontent.com:sub': `repo:${githubOwner}/${githubRepo}:*`,
          },
        }
      ),
      maxSessionDuration: cdk.Duration.hours(1),
    });

    // 3. CDKのデプロイに必要な権限（CDK Bootstrapロールを引き受ける権限）を付与
    // （※AdministratorAccessを直接付けるのではなく、CDK専用のBootstrapロール経由に限定する）
    githubActionsDeployRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['sts:AssumeRole'],
        resources: [`arn:aws:iam::${this.account}:role/cdk-*`],
      })
    );

    // GitHub Actions の Secrets / Variables に設定するためのロールARNを出力
    new cdk.CfnOutput(this, 'GitHubActionsDeployRoleArn', {
      value: githubActionsDeployRole.roleArn,
      description: 'The IAM Role ARN for GitHub Actions OIDC',
    });


    // =================================================================
    // Day 24 - 25: Security & Observability (WAF, CloudWatch)
    // =================================================================
  }
}