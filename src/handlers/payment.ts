interface OrderInput {
  orderId: string;
  userId: string;
  amount: number;
  shouldFail?: boolean; // テスト用にエラーを発生させるフラグ
}

export const handler = async (event: OrderInput) => {
  console.log('[Payment] Processing payment:', JSON.stringify(event));

  if (event.shouldFail) {
    throw new Error('PaymentGatewayTimeoutError: 決済プロバイダとの通信に失敗しました');
  }

  // 決済成功時の結果を返す
  return {
    paymentStatus: 'COMPLETED',
    transactionId: `TXN-${Date.now()}`,
  };
};