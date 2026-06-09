function getBaseUrl(req) {
  const host = req.get('host');
  let proto = req.get('x-forwarded-proto') || req.protocol;
  if (proto === 'http' && host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
    proto = 'https';
  }
  return `${proto}://${host}`;
}

module.exports = { getBaseUrl };
