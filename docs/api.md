# Woodgrove Transfers API

Use this dependency-free HTTP API to validate fictional transfers and inspect immediate or simulated scheduled results. It wraps `src/transfer.js`; no transfer is stored, no money moves, and nothing is executed later.

To start the server, run:

```bash
node server.js              # http://localhost:3000
PORT=8080 node server.js    # another port
```

All responses are JSON (`application/json; charset=utf-8`), except the transfer console at `/`. Amounts are integer euro cents: `12500` is € 125,00.

All fixed dates and timestamps in the examples assume that today is **2026-11-25 in UTC**. When trying a scheduled request on another day, choose a future date within 365 UTC calendar days.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Check that the service is running |
| `GET` | `/ibans/:iban` | Validate and format one IBAN |
| `POST` | `/transfers` | Create a transfer |
| `GET` | `/` | The transfer console (HTML) |

### GET /health

Returns `200` when the service is running.

```bash
curl http://localhost:3000/health
```

```json
{
  "status": "ok",
  "service": "woodgrove-transfers",
  "time": "2026-11-25T09:15:00.000Z"
}
```

### GET /ibans/:iban

Checks one IBAN. Spaces are allowed when URL-encoded (`%20`). Always returns `200` with `valid: true` or `valid: false`; returns `400 INVALID_REQUEST` when the URL can't be decoded.

```bash
curl http://localhost:3000/ibans/NL91%20ABNA%200417%201643%2000
```

```json
{
  "iban": "NL91ABNA0417164300",
  "formatted": "NL91 ABNA 0417 1643 00",
  "valid": true,
  "country": "NL",
  "sepa": true
}
```

| Field | Meaning |
|---|---|
| `iban` | The IBAN without spaces, in capitals |
| `formatted` | The IBAN in groups of four |
| `valid` | Format, length and check digits are correct |
| `country` | Two-letter country code |
| `sepa` | The country is in the SEPA area |

### POST /transfers

Creates a transfer from a JSON transfer request (at most 100 KB).

| Field | Type | Required | Meaning |
|---|---|---|---|
| `fromIban` | string | yes | Account to pay from |
| `toIban` | string | yes | Account of the beneficiary (SEPA only) |
| `beneficiaryName` | string | yes | Name of the beneficiary |
| `amountCents` | integer | yes | Amount in cents, 1 to 2500000 (€ 25.000,00) |
| `description` | string | no | At most 140 characters |
| `instant` | boolean | no | Only literal `true` enables an Instant transfer (fee 0.1%, min € 0,20, max € 2,50) |
| `executionDate` | string | no | A real calendar date in strict `YYYY-MM-DD` form, from UTC today through 365 UTC calendar days ahead, inclusive |

The execution-date rules are:

- Omit `executionDate` for an immediate transfer. A date equal to today in UTC also produces `ACCEPTED`, including with `instant: true`.
- A date from tomorrow through exactly 365 UTC calendar days ahead produces `SCHEDULED` when the request is otherwise valid and Instant is off.
- A past date, a date 366 or more days ahead, or an impossible date such as `2026-02-30` produces `INVALID_EXECUTION_DATE`. Whitespace, timestamps, empty strings, `null`, and non-string values also produce this error; they aren't treated as an omitted date.
- A valid future date with `instant: true` produces `INSTANT_CANNOT_BE_SCHEDULED`. Choose today, omit the date, or turn off Instant.

Validation errors accumulate, and any error makes the result `REJECTED`. Only `SCHEDULED` results include the date-only `executionDate`; omitted-date and today results retain the immediate response shape. Both `ACCEPTED` and `SCHEDULED` return HTTP `201`; neither status confirms payment or future execution.

To create an immediate Instant transfer, send:

```bash
curl -X POST http://localhost:3000/transfers \
  -H "Content-Type: application/json" \
  -d '{"fromIban":"NL20WGBK0123456789","toIban":"FR7630006000011234567890189","beneficiaryName":"Claire Dubois","amountCents":123456,"description":"Invoice 2026-114","instant":true}'
```

`201 Created` when the transfer is accepted:

```json
{
  "id": "TRF-20261125-0001",
  "status": "ACCEPTED",
  "errors": [],
  "fromIban": "NL20WGBK0123456789",
  "toIban": "FR7630006000011234567890189",
  "beneficiaryName": "Claire Dubois",
  "amountCents": 123456,
  "description": "Invoice 2026-114",
  "instant": true,
  "feeCents": 123,
  "createdAt": "2026-11-25T09:15:00.000Z"
}
```

To simulate a standard transfer dated `2026-12-01`, assuming UTC today is `2026-11-25`, send:

```bash
curl -X POST http://localhost:3000/transfers \
  -H "Content-Type: application/json" \
  -d '{
    "fromIban": "NL20WGBK0123456789",
    "toIban": "FR7630006000011234567890189",
    "beneficiaryName": "Claire Dubois",
    "amountCents": 12500,
    "description": "Scheduled demo",
    "instant": false,
    "executionDate": "2026-12-01"
  }'
```

The response is `201 Created` with the selected date retained:

```json
{
  "id": "TRF-20261125-0002",
  "status": "SCHEDULED",
  "errors": [],
  "fromIban": "NL20WGBK0123456789",
  "toIban": "FR7630006000011234567890189",
  "beneficiaryName": "Claire Dubois",
  "amountCents": 12500,
  "description": "Scheduled demo",
  "instant": false,
  "feeCents": 0,
  "createdAt": "2026-11-25T09:15:00.000Z",
  "executionDate": "2026-12-01"
}
```

`SCHEDULED` describes validated scheduling intent only. The API doesn't store the transfer or execute it later.

`422 Unprocessable Entity` when the request is valid JSON but the transfer is rejected. The body is the same transfer object with `status: "REJECTED"` and every problem in `errors`:

```json
{
  "id": "TRF-20261125-0003",
  "status": "REJECTED",
  "errors": [
    { "code": "SAME_ACCOUNT", "message": "You cannot transfer money to the account it comes from." },
    { "code": "INVALID_AMOUNT", "message": "Enter an amount greater than zero." }
  ],
  "fromIban": "NL20WGBK0123456789",
  "toIban": "NL20WGBK0123456789",
  "beneficiaryName": "Jan de Vries",
  "amountCents": 0,
  "description": "",
  "instant": false,
  "feeCents": 0,
  "createdAt": "2026-11-25T09:16:00.000Z"
}
```

## Errors

HTTP errors have this shape:

```json
{ "error": { "code": "INVALID_JSON", "message": "The request body must be a JSON transfer request." } }
```

| Code | Where | HTTP status | Meaning |
|---|---|---|---|
| `INVALID_FROM_IBAN` | transfer `errors` | 422 | `fromIban` is not a valid IBAN |
| `INVALID_TO_IBAN` | transfer `errors` | 422 | `toIban` is not a valid IBAN |
| `NON_SEPA_COUNTRY` | transfer `errors` | 422 | `toIban` is outside the SEPA area |
| `SAME_ACCOUNT` | transfer `errors` | 422 | `fromIban` and `toIban` are the same account |
| `MISSING_BENEFICIARY_NAME` | transfer `errors` | 422 | `beneficiaryName` is missing or empty |
| `INVALID_AMOUNT` | transfer `errors` | 422 | `amountCents` is not a positive integer |
| `AMOUNT_TOO_HIGH` | transfer `errors` | 422 | `amountCents` is above 2500000 (€ 25.000,00) |
| `DESCRIPTION_TOO_LONG` | transfer `errors` | 422 | `description` is longer than 140 characters |
| `INVALID_EXECUTION_DATE` | transfer `errors` | 422 | A supplied date isn't a strict real `YYYY-MM-DD` string in the inclusive UTC today-to-365-day window |
| `INSTANT_CANNOT_BE_SCHEDULED` | transfer `errors` | 422 | A valid future date is combined with `instant: true` |
| `INVALID_JSON` | `error` | 400 | The body of `POST /transfers` is not valid JSON |
| `INVALID_REQUEST` | `error` | 400 | The IBAN in `GET /ibans/:iban` is not URL-encoded correctly |
| `NOT_FOUND` | `error` | 404 | No such route or file |
| `METHOD_NOT_ALLOWED` | `error` | 405 | `/transfers` only accepts `POST` |
| `PAYLOAD_TOO_LARGE` | `error` | 413 | The request body is larger than 100 KB |
| `INTERNAL_ERROR` | `error` | 500 | Unexpected error; details are logged on the server only |

## POST /transfers step by step

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant S as server.js
    participant T as src/transfer.js
    participant I as src/iban.js

    C->>S: POST /transfers (JSON transfer request)
    S->>S: Read body (max 100 KB) and parse JSON
    alt Body too large
        S-->>C: 413 PAYLOAD_TOO_LARGE
    else Invalid JSON
        S-->>C: 400 INVALID_JSON
    else Valid JSON
        S->>T: createTransfer(request)
        T->>T: validateTransfer(request, now)
        T->>T: Check executionDate against UTC today through day 365
        T->>I: isValidIban, countryOf, isSepaCountry
        I-->>T: results
        T->>T: Calculate fee, log with masked IBANs
        T-->>S: transfer (ACCEPTED, SCHEDULED or REJECTED)
        alt ACCEPTED or SCHEDULED
            S-->>C: 201 Created + transfer
        else REJECTED
            S-->>C: 422 Unprocessable Entity + transfer with errors
        end
    end
```
