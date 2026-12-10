import { EventBridgeEvent } from 'aws-lambda';

export const handler = async (
  event: EventBridgeEvent<'Scheduled Event', Record<string, unknown>>
): Promise<void> => {
  console.log('[Batch] Daily batch job started.');
  console.log('Event time:', event.time);

  // ここに日次集計、期限切れデータのクリーンアップ、レポート生成などの定期処理を記述する

  console.log('[Batch] Daily batch job completed.');
};