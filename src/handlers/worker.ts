import { SQSEvent, SQSBatchResponse, SQSBatchItemFailure } from 'aws-lambda';

export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const batchItemFailures: SQSBatchItemFailure[] = [];

  for (const record of event.Records) {
    try {
      console.log(`Processing message ID: ${record.messageId}`);
      console.log(`Body: ${record.body}`);

      // ここに重い非同期処理（メール送信、画像変換、DB集計など）を記述する

    } catch (error) {
      console.error(`Failed to process message ID: ${record.messageId}`, error);
      // 失敗したメッセージIDだけを返す（Partial Batch Response）
      // これにより、同じバッチ内の「成功したメッセージ」まで再処理されるのを防ぐ
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
};