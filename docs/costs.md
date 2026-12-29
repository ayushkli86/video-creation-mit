# Cost model

The owner-only **Cost model** panel is a private simulation. It does not charge, buy, measure or delete anything, and it contacts no provider. Every figure comes from editable assumptions or from charges you type in. It is not a tariff or a quote.

## Hosted team cost

This estimates what an operator would spend on one dedicated installation for one team. Amounts are EUR before tax. 1 GB is 1,000 MB. All defaults are illustrative and have not been checked against any supplier.

| Assumption | Default | Unit |
|---|---:|---|
| Original footage, working copy, deliveries | 750, 300, 900 | MB per episode |
| Retention | empty (keep everything) | months |
| Disk | 0.05 | EUR per GB-month |
| Disk headroom | 0.3 | fraction |
| Backup copies | 4 | full copies kept and sent each month |
| Backup storage | 0.01 | EUR per GB-month |
| Downloads | 80 | GB per month |
| Transfer | 0.01 | EUR per GB |
| Server, monitoring | 15, 2 | EUR per month |
| Complete renders | 3 | per episode |
| Extra compute | 0 | EUR per encoded minute |
| Support | 2 at 30 | hours per month, EUR per hour |
| Onboarding | 120, amortized over 12 | EUR once, months |
| Approved videos | empty (unknown) | per month |
| Projection | 12 | months |

Episodes per month, outputs, minutes, tokens, rates, exchange rates and collection fees come from the other sections of the panel.

### Arithmetic

For month `m`:

- New storage = episodes × (original + working copy + deliveries) / 1,000.
- Stored = new storage × `m`, or × the smaller of `m` and the retention months.
- Disk = stored × (1 + headroom) × disk rate.
- Backups = stored × copies × backup rate.
- Transfer = (downloads + stored × copies) × transfer rate.
- Server and compute = server cost, plus encoded minutes × extra compute rate. Encoded minutes are episodes × outputs × minutes × complete renders. Monitoring is a separate line.
- Support = hours × hourly rate.
- Onboarding = onboarding / amortization months while `m` is within them, when amortized.
- API = estimated AI spend converted to EUR. A known AI charge replaces the estimate. The AI ceiling is not used here.

**Cost per team** is the sum of those lines. **Cost per approved video** divides it by the approved videos per month, where a video is one finished output. It stays unknown while that field is empty or zero. It is not the same field as approved episodes in the scenario comparison.

**Break-even fee** = (cost + fixed collection charge) / (1 − collection rate). It is shown by month, and as one flat fee over the average cost of the projection. When onboarding is billed separately, it is left out of the monthly figures and the panel shows the one-time charge that would cover it and its own collection. Onboarding is counted in one place or the other, never both.

Calculations use unrounded values. Each displayed amount is rounded to the cent, so the displayed lines can differ from the total by a cent.

### Managed fee comparison

The 19 and 29 EUR scenarios are compared with the whole hosted team cost: fee − collection − month cost. **Before support** adds support back, and **Support covered** converts a positive remainder into minutes at the hourly rate.

With the defaults:

| | Month 1 | Month 12 |
|---|---:|---:|
| Stored | 23.4 GB | 280.8 GB |
| Cost per team, onboarding amortized | 92.15 EUR | 129.48 EUR |
| Break-even monthly fee | 94.48 EUR | 132.64 EUR |

At 29 EUR with onboarding billed separately, about 5.96 EUR is left for support in month 1, or 11.9 minutes. With onboarding amortized, the fee is 4.04 EUR short before any support.

## Earlier saved assumptions

Records saved before this model open with the defaults above. Nothing is rewritten until the owner saves. The former flat infrastructure and support amounts are no longer editable. If they differ from the old defaults of 3 and 5 EUR, the infrastructure amount becomes the server cost (with no separate monitoring) and the support amount becomes the equivalent support hours.

## Limits

- One dedicated installation per team. Shared hosting and volume discounts are not modelled.
- Taxes, video generation, shared company costs and payment disputes are excluded.
- Other monthly and per-episode costs, and known charges except AI, affect only the scenario comparison and meters.
- Storage uses end-of-month volume, with the same episode count every month.
- Before setting a price, measure support time, storage, transfer, incidents and approved videos in a pilot with authorised data.
