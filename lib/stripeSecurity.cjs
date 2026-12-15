const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function expectedPayment(metadata) {
  const pack = metadata?.pack;
  if (pack === '1') return { amount: 100, credits: 5 };
  if (pack === '5') return { amount: 500, credits: 25 };
  if (pack === '10') return { amount: 1000, credits: 50 };

  const customMatch = typeof pack === 'string' && pack.match(/^custom_([1-9][0-9]{0,2})$/);
  if (!customMatch) return null;
  const euros = Number(customMatch[1]);
  if (!Number.isInteger(euros) || euros > 100) return null;
  return { amount: euros * 100, credits: euros * 5 };
}


function isOwnedCheckoutSession(session, userId, expectedLiveMode) {
  if (!session || typeof session !== 'object' || typeof userId !== 'string') return false;
  const expectedPrefix = expectedLiveMode ? 'cs_live_' : 'cs_test_';
  return session.object === 'checkout.session' &&
    typeof session.id === 'string' &&
    /^cs_(test|live)_[A-Za-z0-9]+$/.test(session.id) &&
    session.id.startsWith(expectedPrefix) &&
    session.livemode === expectedLiveMode &&
    session.mode === 'payment' &&
    session.metadata?.user_id === userId &&
    (session.client_reference_id == null || session.client_reference_id === userId);
}

function validatePaidCheckoutSession(session, expectedLiveMode) {
  if (!session || typeof session !== 'object') return null;

  const userId = session.metadata?.user_id;
  const expected = expectedPayment(session.metadata);
  const metadataCredits = Number(session.metadata?.credits);
  const metadataAmount = Number(session.metadata?.expected_amount);

  if (
    !isOwnedCheckoutSession(session, session.metadata?.user_id, expectedLiveMode) ||
    session.status !== 'complete' ||
    typeof session.id !== 'string' ||
    !/^cs_(test|live)_[A-Za-z0-9]+$/.test(session.id) ||
    !session.id.startsWith(expectedLiveMode ? 'cs_live_' : 'cs_test_') ||
    session.livemode !== expectedLiveMode ||
    session.mode !== 'payment' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'eur' ||
    !USER_ID_PATTERN.test(userId || '') ||
    !expected ||
    !Number.isSafeInteger(metadataCredits) ||
    metadataCredits !== expected.credits ||
    session.metadata?.credits !== String(expected.credits) ||
    (session.metadata?.expected_amount !== undefined &&
      (!Number.isSafeInteger(metadataAmount) || metadataAmount !== expected.amount ||
        session.metadata.expected_amount !== String(expected.amount))) ||
    session.amount_total !== expected.amount
  ) {
    return null;
  }

  return { userId, credits: expected.credits };
}

module.exports = { expectedPayment, isOwnedCheckoutSession, validatePaidCheckoutSession };
