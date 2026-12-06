import { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';

// ※パフォーマンス最適化: ハンドラーの外側で初期化処理を行う（再利用される）
const initTime = new Date().toISOString();

export const handler = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> => {
  console.log('Event:', JSON.stringify(event, null, 2));

  // 環境変数からテーブル名を取得
  const tableName = process.env.TABLE_NAME;

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: 'Hello from Lambda!',
      tableName,
      initTime,
      requestTime: new Date().toISOString(),
    }),
  };
};