describe('transfer', () => {
  const { validateTransfer, createTransfer, calculateFee } = Woodgrove.transfer;

  const validRequest = () => ({
    fromIban: 'NL20WGBK0123456789',
    toIban: 'FR7630006000011234567890189',
    beneficiaryName: 'Claire Dubois',
    amountCents: 12500,
    description: 'Invoice 2026-114',
    instant: false,
  });

  const codesOf = (request) => validateTransfer(request).errors.map((error) => error.code);

  test('a valid request has no errors', () => {
    expect(validateTransfer(validRequest())).toEqual({ ok: true, errors: [] });
  });

  test('every error has a code and a plain-English message', () => {
    const { ok, errors } = validateTransfer({});
    expect(ok).toBe(false);
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors) {
      expect(error.code).toMatch(/^[A-Z_]+$/);
      expect(error.message.length).toBeGreaterThan(10);
    }
  });

  test('rejects an invalid beneficiary IBAN', () => {
    expect(codesOf({ ...validRequest(), toIban: 'FR7630006000011234567890188' })).toEqual(['INVALID_TO_IBAN']);
  });

  test('rejects a transfer to the same account', () => {
    const request = { ...validRequest(), toIban: 'NL20WGBK0123456789' };
    expect(codesOf(request)).toEqual(['SAME_ACCOUNT']);
  });

  test('rejects the same account written with spaces or lowercase letters', () => {
    const request = { ...validRequest(), toIban: 'nl20 wgbk 0123 4567 89' };
    expect(codesOf(request)).toEqual(['SAME_ACCOUNT']);
  });

  test('rejects an invalid account to pay from', () => {
    expect(codesOf({ ...validRequest(), fromIban: 'NL21WGBK0123456789' })).toEqual(['INVALID_FROM_IBAN']);
  });

  test('rejects beneficiaries outside the SEPA area', () => {
    expect(codesOf({ ...validRequest(), toIban: 'TR330006100519786457841326' })).toEqual(['NON_SEPA_COUNTRY']);
  });

  test('accepts exactly € 25.000,00 and a description of exactly 140 characters', () => {
    expect(codesOf({ ...validRequest(), amountCents: 2500000, description: 'x'.repeat(140) })).toEqual([]);
  });

  test('rejects a description longer than 140 characters', () => {
    expect(codesOf({ ...validRequest(), description: 'x'.repeat(141) })).toEqual(['DESCRIPTION_TOO_LONG']);
  });

  test('requires a beneficiary name', () => {
    expect(codesOf({ ...validRequest(), beneficiaryName: '' })).toEqual(['MISSING_BENEFICIARY_NAME']);
    expect(codesOf({ ...validRequest(), beneficiaryName: '   ' })).toEqual(['MISSING_BENEFICIARY_NAME']);
  });

  test('the amount must be a positive integer number of cents', () => {
    expect(codesOf({ ...validRequest(), amountCents: 0 })).toEqual(['INVALID_AMOUNT']);
    expect(codesOf({ ...validRequest(), amountCents: -100 })).toEqual(['INVALID_AMOUNT']);
    expect(codesOf({ ...validRequest(), amountCents: 12.5 })).toEqual(['INVALID_AMOUNT']);
    expect(codesOf({ ...validRequest(), amountCents: '12500' })).toEqual(['INVALID_AMOUNT']);
  });

  test('rejects amounts above € 25.000,00', () => {
    expect(codesOf({ ...validRequest(), amountCents: 3000000 })).toEqual(['AMOUNT_TOO_HIGH']);
  });

  test('createTransfer accepts a valid request', () => {
    const now = new Date('2026-11-25T09:15:00.000Z');
    const transfer = createTransfer({ ...validRequest(), toIban: 'fr76 3000 6000 0112 3456 7890 189' }, now);

    expect(transfer.status).toBe('ACCEPTED');
    expect(transfer.errors).toEqual([]);
    expect(transfer.id).toMatch(/^TRF-20261125-\d{4}$/);
    expect(transfer.toIban).toBe('FR7630006000011234567890189');
    expect(transfer.amountCents).toBe(12500);
    expect(transfer.instant).toBe(false);
    expect(transfer.createdAt).toBe('2026-11-25T09:15:00.000Z');
  });

  test('createTransfer gives every transfer its own id', () => {
    const first = createTransfer(validRequest());
    const second = createTransfer(validRequest());
    expect(first.id).not.toBe(second.id);
  });

  test('createTransfer rejects an invalid request and lists the errors', () => {
    const transfer = createTransfer({ ...validRequest(), amountCents: 0 });
    expect(transfer.status).toBe('REJECTED');
    expect(transfer.errors.map((error) => error.code)).toEqual(['INVALID_AMOUNT']);
  });

  describe('scheduled transfers (WGB-106)', () => {
    const now = new Date('2026-11-25T09:15:00.000Z');

    test('a valid future date creates a scheduled transfer using the supplied clock', () => {
      const request = { ...validRequest(), executionDate: '2026-12-01' };
      expect(validateTransfer(request, now)).toEqual({ ok: true, errors: [] });
      const transfer = createTransfer(request, now);
      expect(transfer.status).toBe('SCHEDULED');
      expect(transfer.executionDate).toBe('2026-12-01');
      expect(transfer.createdAt).toBe('2026-11-25T09:15:00.000Z');
      expect(transfer.id).toMatch(/^TRF-20261125-\d{4}$/);
      expect(transfer.feeCents).toBe(0);
      expect(transfer.amountCents).toBe(12500);
    });

    test('omitting the date preserves immediate behavior and the result shape', () => {
      const transfer = createTransfer(validRequest(), now);
      expect(validateTransfer(validRequest(), now)).toEqual({ ok: true, errors: [] });
      expect(transfer.status).toBe('ACCEPTED');
      expect(Object.keys(transfer)).toEqual([
        'id', 'status', 'errors', 'fromIban', 'toIban', 'beneficiaryName',
        'amountCents', 'description', 'instant', 'feeCents', 'createdAt',
      ]);
    });

    test('today is accepted, including with Instant and its unchanged fee', () => {
      for (const instant of [false, true]) {
        const request = { ...validRequest(), amountCents: 123456, executionDate: '2026-11-25', instant };
        expect(validateTransfer(request, now)).toEqual({ ok: true, errors: [] });
        const transfer = createTransfer(request, now);
        expect(transfer.status).toBe('ACCEPTED');
        expect(transfer.feeCents).toBe(instant ? 123 : 0);
      }
    });

    for (const executionDate of ['2026-11-24', '2027-11-26', '2026-02-30']) {
      test(`WGB-106 rejects ${executionDate}`, () => {
        const request = { ...validRequest(), executionDate };
        expect(validateTransfer(request, now).errors.map((error) => error.code)).toEqual(['INVALID_EXECUTION_DATE']);
        expect(createTransfer(request, now).status).toBe('REJECTED');
      });
    }

    test('a valid future date conflicts with literal Instant mode', () => {
      const request = { ...validRequest(), executionDate: '2026-12-01', instant: true };
      expect(validateTransfer(request, now).errors.map((error) => error.code)).toEqual(['INSTANT_CANNOT_BE_SCHEDULED']);
      const transfer = createTransfer(request, now);
      expect(transfer.status).toBe('REJECTED');
      expect(transfer.errors[0].message).toContain('turn off Instant');
    });

    test('only literal true enables Instant for scheduling', () => {
      for (const instant of ['true', 1, null]) {
        const transfer = createTransfer({ ...validRequest(), executionDate: '2026-12-01', instant }, now);
        expect(transfer.status).toBe('SCHEDULED');
        expect(transfer.instant).toBe(false);
        expect(transfer.feeCents).toBe(0);
      }
    });

    for (const executionDate of ['2026-11-26', '2027-11-25']) {
      test(`accepts scheduling at the inclusive boundary ${executionDate}`, () => {
        const request = { ...validRequest(), executionDate };
        expect(validateTransfer(request, now)).toEqual({ ok: true, errors: [] });
        const transfer = createTransfer(request, now);
        expect(transfer.status).toBe('SCHEDULED');
        expect(transfer.executionDate).toBe(executionDate);
      });
    }

    test('rejects malformed, empty and non-string date values rather than treating them as omitted', () => {
      const invalidDates = [
        '', ' ', ' 2026-12-01', '2026-12-01 ', '2026-12-01\n',
        '2026-12-01T00:00:00.000Z', '2026-12-01Z', '2026-1-01', '26-12-01',
        '2026/12/01', '2026-00-01', '2026-13-01', '2026-12-00', '2026-12-32',
        '2026-11-31', null, undefined, true, false, 20261201, NaN,
        new Date('2026-12-01T00:00:00.000Z'), ['2026-12-01'], {},
      ];
      for (const executionDate of invalidDates) {
        const request = { ...validRequest(), executionDate };
        const validation = validateTransfer(request, now);
        expect(validation.ok).toBe(false);
        expect(validation.errors.map((error) => error.code)).toEqual(['INVALID_EXECUTION_DATE']);
        expect(validation.errors[0].message.length).toBeGreaterThan(10);
        expect(createTransfer(request, now).status).toBe('REJECTED');
      }
    });

    for (const [clock, executionDate, status] of [
      ['2028-02-28T12:00:00.000Z', '2028-02-29', 'SCHEDULED'],
      ['2027-02-28T12:00:00.000Z', '2027-02-29', 'REJECTED'],
      ['2000-02-28T12:00:00.000Z', '2000-02-29', 'SCHEDULED'],
      ['2100-02-28T12:00:00.000Z', '2100-02-29', 'REJECTED'],
      ['2028-02-29T12:00:00.000Z', '2029-02-28', 'SCHEDULED'],
      ['2028-02-29T12:00:00.000Z', '2029-03-01', 'REJECTED'],
    ]) {
      test(`leap-year calendar rules produce ${status} for ${executionDate} from ${clock}`, () => {
        const request = { ...validRequest(), executionDate };
        const fixedNow = new Date(clock);
        const transfer = createTransfer(request, fixedNow);
        expect(transfer.status).toBe(status);
        expect(validateTransfer(request, fixedNow).errors.map((error) => error.code))
          .toEqual(status === 'REJECTED' ? ['INVALID_EXECUTION_DATE'] : []);
      });
    }

    for (const [clock, executionDate, status] of [
      ['2026-11-24T23:59:59.999Z', '2026-11-25', 'SCHEDULED'],
      ['2026-11-25T00:00:00.000Z', '2026-11-25', 'ACCEPTED'],
      ['2026-11-26T00:00:00.000Z', '2026-11-25', 'REJECTED'],
      ['2026-12-31T23:59:59.999Z', '2027-01-01', 'SCHEDULED'],
      ['2027-01-01T00:00:00.000Z', '2026-12-31', 'REJECTED'],
      ['2026-12-31T23:30:00-02:00', '2027-01-01', 'ACCEPTED'],
      ['2027-01-01T00:30:00+02:00', '2027-01-01', 'SCHEDULED'],
    ]) {
      test(`UTC date boundaries produce ${status} for ${executionDate} at ${clock}`, () => {
        const request = { ...validRequest(), executionDate };
        const fixedNow = new Date(clock);
        expect(createTransfer(request, fixedNow).status).toBe(status);
        expect(validateTransfer(request, fixedNow).ok).toBe(status !== 'REJECTED');
      });
    }

    test('a future date never hides other errors or makes an invalid transfer scheduled', () => {
      const request = { ...validRequest(), executionDate: '2026-12-01', amountCents: 0 };
      expect(validateTransfer(request, now).errors.map((error) => error.code)).toEqual(['INVALID_AMOUNT']);
      expect(createTransfer(request, now).status).toBe('REJECTED');
    });

    test('scheduling errors accumulate with existing transfer errors', () => {
      for (const [executionDate, schedulingCode] of [
        ['2026-12-01', 'INSTANT_CANNOT_BE_SCHEDULED'],
        ['2026-02-30', 'INVALID_EXECUTION_DATE'],
      ]) {
        const request = { ...validRequest(), executionDate, instant: true, amountCents: 0, beneficiaryName: '' };
        const transfer = createTransfer(request, now);
        expect(transfer.status).toBe('REJECTED');
        expect(transfer.errors.map((error) => error.code))
          .toEqual(['MISSING_BENEFICIARY_NAME', 'INVALID_AMOUNT', schedulingCode]);
        expect(validateTransfer(request, now).errors).toEqual(transfer.errors);
      }
    });

    test('scheduled results keep masked logging with no customer names', () => {
      const logs = [];
      const originalLog = console.log;
      console.log = (line) => logs.push(line);
      try {
        createTransfer({ ...validRequest(), executionDate: '2026-12-01' }, now);
      } finally {
        console.log = originalLog;
      }
      const output = logs.join('\n');
      expect(output).toContain('SCHEDULED');
      expect(output).toContain('NL************6789');
      expect(output).toContain('FR*********************0189');
      expect(output).not.toContain('NL20WGBK0123456789');
      expect(output).not.toContain('FR7630006000011234567890189');
      expect(output).not.toContain('Claire Dubois');
    });
  });

  describe('instant fee (WGB-104)', () => {
    const feeFor = (amountCents, instant) => createTransfer({ ...validRequest(), amountCents, instant }).feeCents;

    test('€ 100,00 instant costs the minimum of € 0,20', () => {
      expect(feeFor(10000, true)).toBe(20);
    });

    test('€ 1.234,56 instant costs € 1,23', () => {
      expect(feeFor(123456, true)).toBe(123);
    });

    test('€ 10.000,00 instant costs the maximum of € 2,50', () => {
      expect(feeFor(1000000, true)).toBe(250);
    });

    test('standard transfers are free', () => {
      expect(feeFor(50000, false)).toBe(0);
    });

    test('rounds half up to whole cents', () => {
      expect(calculateFee(123500, true)).toBe(124);
      expect(calculateFee(123499, true)).toBe(123);
    });

    test('an invalid amount has no fee', () => {
      expect(calculateFee(0, true)).toBe(0);
      expect(calculateFee(Number.NaN, true)).toBe(0);
    });
  });

  test('createTransfer logs masked IBANs and no names', () => {
    const logs = [];
    const originalLog = console.log;
    console.log = (line) => logs.push(line);
    try {
      createTransfer(validRequest());
    } finally {
      console.log = originalLog;
    }
    const output = logs.join('\n');
    expect(output).toContain('NL************6789');
    expect(output).not.toContain('NL20WGBK0123456789');
    expect(output).not.toContain('Claire Dubois');
  });
});
