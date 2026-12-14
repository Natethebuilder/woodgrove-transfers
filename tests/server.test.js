describe('server (WGB-103)', () => {
  // The HTTP API only exists in Node. In the browser runner these tests are skipped.
  if (typeof window !== 'undefined' || typeof require !== 'function') {
    test('server tests run in Node only (node tests/run.js)', () => {});
    return;
  }

  const http = require('node:http');
  const server = require('../server');
  const transfers = require('../src/transfer');

  async function call(method, path, body) {
    await new Promise((resolve) => server.listen(0, resolve));
    try {
      return await new Promise((resolve, reject) => {
        const req = http.request({ port: server.address().port, method, path }, (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(body);
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  const validRequest = () => ({
    fromIban: 'NL20WGBK0123456789',
    toIban: 'FR7630006000011234567890189',
    beneficiaryName: 'Claire Dubois',
    amountCents: 12500,
    description: 'API transfer',
    instant: false,
  });

  function utcDateDaysAhead(days) {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  test('creates a future scheduled transfer with HTTP 201 and its date unchanged', async () => {
    const executionDate = utcDateDaysAhead(7);
    const response = await call('POST', '/transfers', JSON.stringify({ ...validRequest(), executionDate }));
    expect(response.status).toBe(201);
    expect(response.body.status).toBe('SCHEDULED');
    expect(response.body.executionDate).toBe(executionDate);
    expect(response.body.errors).toEqual([]);
    expect(response.body.feeCents).toBe(0);
  });

  test('omitting the execution date keeps immediate acceptance and its response shape', async () => {
    const response = await call('POST', '/transfers', JSON.stringify(validRequest()));
    expect(response.status).toBe(201);
    expect(response.body.status).toBe('ACCEPTED');
    expect(response.body.errors).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(response.body, 'executionDate')).toBe(false);
    expect(response.body.feeCents).toBe(0);
  });

  test('invalid execution dates return 422 with transfer validation errors', async () => {
    const future = utcDateDaysAhead(7);
    const invalidDates = [
      '', null, 20261201, true, {}, [future], ` ${future}`, `${future}T00:00:00.000Z`,
      '2026-02-30', utcDateDaysAhead(-1), utcDateDaysAhead(367),
    ];
    for (const executionDate of invalidDates) {
      const response = await call('POST', '/transfers', JSON.stringify({ ...validRequest(), executionDate }));
      expect(response.status).toBe(422);
      expect(response.body.status).toBe('REJECTED');
      expect(response.body.errors.map((error) => error.code)).toEqual(['INVALID_EXECUTION_DATE']);
      expect(response.body.errors[0].message.length).toBeGreaterThan(10);
      expect(response.body.error).toBeUndefined();
    }
  });

  test('a future Instant transfer returns 422 with the scheduling conflict', async () => {
    const request = { ...validRequest(), executionDate: utcDateDaysAhead(7), instant: true };
    const response = await call('POST', '/transfers', JSON.stringify(request));
    expect(response.status).toBe(422);
    expect(response.body.status).toBe('REJECTED');
    expect(response.body.errors.map((error) => error.code)).toEqual(['INSTANT_CANNOT_BE_SCHEDULED']);
    expect(response.body.error).toBeUndefined();
  });

  test('a future date does not turn other validation failures into successful creations', async () => {
    const request = { ...validRequest(), executionDate: utcDateDaysAhead(7), amountCents: 0 };
    const response = await call('POST', '/transfers', JSON.stringify(request));
    expect(response.status).toBe(422);
    expect(response.body.status).toBe('REJECTED');
    expect(response.body.errors.map((error) => error.code)).toEqual(['INVALID_AMOUNT']);
  });

  test('malformed JSON retains the HTTP error envelope', async () => {
    const response = await call('POST', '/transfers', '{');
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'INVALID_JSON', message: 'The request body must be a JSON transfer request.' },
    });
  });

  test('a 500 response does not reveal the stack trace', async () => {
    const original = transfers.createTransfer;
    const originalError = console.error;
    transfers.createTransfer = () => {
      throw new Error('database password is hunter2');
    };
    console.error = () => {};
    try {
      const response = await call('POST', '/transfers', '{}');
      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe('INTERNAL_ERROR');
      expect(JSON.stringify(response.body)).not.toContain('hunter2');
      expect(response.body.error.stack).toBeUndefined();
    } finally {
      transfers.createTransfer = original;
      console.error = originalError;
    }
  });

  test('rejects request bodies larger than 100 KB', async () => {
    const response = await call('POST', '/transfers', JSON.stringify({ description: 'x'.repeat(200 * 1024) }));
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  test('a badly encoded IBAN in the URL is a 400, not a crash', async () => {
    const response = await call('GET', '/ibans/%E0%A4%A');
    expect(response.status).toBe(400);
  });

  test('the screening API key is not hardcoded', () => {
    expect(Woodgrove.config.screening.apiKey).not.toMatch(/^wgb_live_/);
  });
});
