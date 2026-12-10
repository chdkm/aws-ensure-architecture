import { SQSEvent, SQSBatchResponse, SQSBatchItemFailure } from 'aws-lambda';

export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const batchItemFailures: SQSBatchItemFailure[] = [];

  for (const record of event.Records) {
    try {
      console.log(`[Analytics] Processing message ID: ${record.messageId}`);
      // SNSの rawMessageDelivery: true を設定しているため、
      // SNSのメタデータラッパーなしで元のJSONボディを直接パースできる
      console.log(`[Analytics] Payload: ${record.body}`);

      // ここに分析基盤へのデータ送信や集計処理を記述する

    } catch (error) {
      console.error(`[Analytics] Failed to process message ID: ${record.messageId}`, error);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
};
