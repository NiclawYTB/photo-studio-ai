function getApiErrorMessage(data, fallback = 'Une erreur est survenue.') {
  if (typeof data?.error === 'string') return data.error;
  if (typeof data?.error?.message === 'string') return data.error.message;
  if (typeof data?.message === 'string') return data.message;
  return fallback;
}

module.exports = { getApiErrorMessage };
